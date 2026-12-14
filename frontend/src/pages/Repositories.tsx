import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { backend, organizations, repositoryApi, type GitHubInstallation, type Organization, type Repository } from "../auth/api";

export function Repositories() {
  const { organizationId = "" } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const requestedInstallation = new URLSearchParams(location.search).get("installation");
  const [organization, setOrganization] = useState<Organization>();
  const [items, setItems] = useState<Repository[]>([]);
  const [installations, setInstallations] = useState<GitHubInstallation[]>([]);
  const [available, setAvailable] = useState<Array<{
    githubRepositoryId: number;
    name: string;
    fullName: string;
    description: string | null;
    isPrivate: boolean;
    defaultBranch: string | null;
    htmlUrl: string;
    connected: boolean;
  }>>([]);
  const [selectedInstallation, setSelectedInstallation] = useState<number | undefined>(
    requestedInstallation ? Number(requestedInstallation) : undefined,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyRepository, setBusyRepository] = useState<number>();
  const [busy, setBusy] = useState(false);
  const canManage = organization?.role === "OWNER" || organization?.role === "ADMIN";
  const activeInstallations = useMemo(
    () => installations.filter((item) => item.status !== "revoked"),
    [installations],
  );

  async function load() {
    setError("");
    try {
      const [org, repos, installs] = await Promise.all([
        organizations.details(organizationId),
        repositoryApi.list(organizationId),
        repositoryApi.installations(organizationId),
      ]);
      setOrganization(org.organization);
      setItems(repos.repositories);
      setInstallations(installs.installations);
      setSelectedInstallation((current) => {
        if (requestedInstallation && installs.installations.some((item) => item.installationId === Number(requestedInstallation))) {
          return Number(requestedInstallation);
        }
        if (current && installs.installations.some((item) => item.installationId === current)) return current;
        return installs.installations.find((item) => item.status !== "revoked")?.installationId;
      });
    } catch {
      setError("Could not load repository connections. Check your organization access and try again.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [organizationId]);

  useEffect(() => {
    if (!selectedInstallation) {
      setAvailable([]);
      return;
    }
    let active = true;
    repositoryApi.available(organizationId, selectedInstallation)
      .then(({ repositories }) => { if (active) setAvailable(repositories); })
      .catch(() => { if (active) setAvailable([]); });
    return () => { active = false; };
  }, [organizationId, selectedInstallation]);

  async function connect(repositoryId: number) {
    setBusyRepository(repositoryId);
    setError("");
    try {
      if (!selectedInstallation) return;
      await repositoryApi.connect(organizationId, selectedInstallation, repositoryId);
      await load();
      const result = await repositoryApi.available(organizationId, selectedInstallation);
      setAvailable(result.repositories);
    } catch (reason) {
      setError(reason instanceof Error && reason.message === "repository_already_connected"
        ? "This repository is already connected to the organization."
        : "Could not connect the repository. Verify the installation still grants access.");
    } finally {
      setBusyRepository(undefined);
    }
  }

  async function sync(repository: Repository) {
    setBusyRepository(repository.githubRepositoryId);
    try {
      await repositoryApi.sync(repository.id);
      await load();
    } catch {
      setError("Could not synchronize this repository. Its installation may have been revoked.");
    } finally {
      setBusyRepository(undefined);
    }
  }

  async function disconnect(repository: Repository) {
    setBusyRepository(repository.githubRepositoryId);
    try {
      await repositoryApi.disconnect(repository.id);
      await load();
    } catch {
      setError("Could not disconnect this repository.");
    } finally {
      setBusyRepository(undefined);
    }
  }

  function install() {
    window.location.assign(
      `${backend}/github/installations/start?organizationId=${encodeURIComponent(organizationId)}`,
    );
  }

  if (loading) return <section className="panel wide-panel" role="status">Loading repositories…</section>;
  return (
    <section className="panel wide-panel repository-page">
      <Link to="/organizations" className="back-link">← Organizations</Link>
      <div className="page-heading">
        <div>
          <h1>{organization?.name ?? "Repositories"}</h1>
          <p>Connect repositories from a GitHub App installation.</p>
        </div>
        {canManage && <button className="small-primary" onClick={install}>Connect GitHub</button>}
      </div>
      {error && <p className="alert" role="alert">{error}</p>}
      {!canManage && <p className="notice">Only organization owners and admins can connect or configure repositories.</p>}
      <div className="installation-list">
        <h2>GitHub installations</h2>
        {!installations.length && <p>No installations are connected to this MergeGuard organization.</p>}
        {installations.map((item) => (
          <div className="installation-card" key={item.installationId}>
            <span>
              <strong>{item.accountLogin}</strong>
              <small>{item.accountType} account · {item.repositorySelection} repositories</small>
            </span>
            <span className={`status status-${item.status}`}>{item.status.replace("_", " ")}</span>
          </div>
        ))}
      </div>
      {canManage && activeInstallations.length > 0 && (
        <div className="selection-panel">
          <h2>Select repositories</h2>
          <label htmlFor="installation-select">Installation</label>
          <select
            id="installation-select"
            value={selectedInstallation ?? ""}
            onChange={(event) => setSelectedInstallation(Number(event.target.value))}
          >
            {activeInstallations.map((item) => (
              <option value={item.installationId} key={item.installationId}>
                {item.accountLogin} ({item.accountType})
              </option>
            ))}
          </select>
          <div className="available-repositories">
            {available.map((repository) => (
              <div className="repository-row" key={repository.githubRepositoryId}>
                <span>
                  <strong>{repository.fullName}</strong>
                  <small>{repository.description || "No description"} · {repository.isPrivate ? "Private" : "Public"}</small>
                </span>
                {repository.connected ? (
                  <span className="status status-active">Connected</span>
                ) : (
                  <button
                    className="small-primary"
                    disabled={busyRepository === repository.githubRepositoryId}
                    onClick={() => void connect(repository.githubRepositoryId)}
                  >
                    {busyRepository === repository.githubRepositoryId ? "Connecting…" : "Connect"}
                  </button>
                )}
              </div>
            ))}
            {!available.length && <p>No repositories are currently accessible to this installation.</p>}
          </div>
        </div>
      )}
      <div className="connected-repositories">
        <h2>Connected repositories</h2>
        {!items.length && <p>Choose repositories above to connect them.</p>}
        {items.map((repository) => (
          <div className="repository-row" key={repository.id}>
            <Link to={`/repositories/${repository.id}`}>
              <strong>{repository.fullName}</strong>
              <small>{repository.description || "No description"} · {repository.isPrivate ? "Private" : "Public"}</small>
            </Link>
            <span className={`status status-${repository.connectionStatus}`}>
              {repository.connectionStatus.replaceAll("_", " ")}
            </span>
            {canManage && (
              <>
                <button className="text-button" disabled={busyRepository === repository.githubRepositoryId} onClick={() => void sync(repository)}>Sync</button>
                <button className="text-button danger" disabled={busyRepository === repository.githubRepositoryId} onClick={() => void disconnect(repository)}>Disconnect</button>
              </>
            )}
          </div>
        ))}
      </div>
      <button className="text-button" onClick={() => navigate("/organizations")}>Back to organizations</button>
    </section>
  );
}
