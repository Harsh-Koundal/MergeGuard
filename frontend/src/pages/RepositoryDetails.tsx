import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  organizations,
  repositoryApi,
  type OrganizationMember,
  type Repository,
} from "../auth/api";

export function RepositoryDetails() {
  const { repositoryId = "" } = useParams();
  const navigate = useNavigate();
  const [repository, setRepository] = useState<Repository>();
  const [members, setMembers] = useState<OrganizationMember[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [branches, setBranches] = useState("");
  const [mergeUsers, setMergeUsers] = useState<string[]>([]);
  const [administrators, setAdministrators] = useState<string[]>([]);
  const [permission, setPermission] = useState<Repository["settings"]["defaultMergePermission"]>("ALL_MEMBERS");
  const [enabled, setEnabled] = useState(false);
  const [auditLogging, setAuditLogging] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    repositoryApi.details(repositoryId)
      .then(async (result) => {
        const [memberList, organization] = await Promise.all([
          organizations.members(result.repository.organizationId),
          organizations.details(result.repository.organizationId),
        ]);
        if (!active) return;
        setRepository(result.repository);
        setMembers(memberList.members);
        setCanManage(organization.organization.role === "OWNER" || organization.organization.role === "ADMIN");
        setBranches(result.repository.settings.protectedBranches.join("\n"));
        setMergeUsers(result.repository.settings.mergeUsers);
        setAdministrators(result.repository.settings.administrators);
        setPermission(result.repository.settings.defaultMergePermission);
        setEnabled(result.repository.settings.mergeGuardEnabled);
        setAuditLogging(result.repository.settings.auditLogging);
      })
      .catch(() => { if (active) setError("Could not load repository settings."); });
    return () => { active = false; };
  }, [repositoryId]);

  function toggleUser(setter: (value: string[]) => void, current: string[], userId: string) {
    setter(current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId]);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      const result = await repositoryApi.updateSettings(repositoryId, {
        mergeGuardEnabled: enabled,
        protectedBranches: branches.split("\n").map((branch) => branch.trim()).filter(Boolean),
        mergeUsers,
        administrators,
        defaultMergePermission: permission,
        auditLogging,
      });
      setRepository(result.repository);
      setSaved(true);
    } catch {
      setError("Could not save settings. Verify selected users are still organization members.");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!repository) return;
    setBusy(true);
    try {
      await repositoryApi.disconnect(repository.id);
      navigate(`/organizations/${repository.organizationId}/repositories`);
    } catch {
      setError("Could not disconnect this repository.");
    } finally {
      setBusy(false);
    }
  }

  if (error && !repository) return <section className="panel wide-panel"><p className="alert" role="alert">{error}</p></section>;
  if (!repository) return <section className="panel wide-panel" role="status">Loading repository…</section>;
  return (
    <section className="panel wide-panel repository-details">
      <Link to={`/organizations/${repository.organizationId}/repositories`} className="back-link">← Repositories</Link>
      <div className="page-heading">
        <div>
          <h1>{repository.fullName}</h1>
          <p>{repository.description || "No description"} · {repository.isPrivate ? "Private" : "Public"}</p>
        </div>
        <span className={`status status-${repository.connectionStatus}`}>{repository.connectionStatus.replaceAll("_", " ")}</span>
      </div>
      <a className="external-link" href={repository.htmlUrl} target="_blank" rel="noreferrer">Open on GitHub ↗</a>
      <form onSubmit={(event) => void save(event)}>
        <h2>Repository settings</h2>
        <p className="notice policy-notice">
          These settings record MergeGuard policy only. They do not block direct merges on GitHub; merge enforcement is not available in this phase.
        </p>
        <label className="check-row">
          <input type="checkbox" checked={enabled} disabled={!canManage} onChange={(event) => setEnabled(event.target.checked)} />
          Enable MergeGuard management
        </label>
        <label htmlFor="protected-branches">Protected branches</label>
        <textarea
          id="protected-branches"
          rows={4}
          value={branches}
          disabled={!canManage}
          onChange={(event) => setBranches(event.target.value)}
          placeholder={repository.defaultBranch ?? "main"}
        />
        <fieldset>
          <legend>Users who can merge</legend>
          {members.map((member) => (
            <label className="check-row" key={member.userId}>
              <input
                type="checkbox"
                checked={mergeUsers.includes(member.userId)}
                disabled={!canManage}
                onChange={() => toggleUser(setMergeUsers, mergeUsers, member.userId)}
              />
              @{member.username}
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>Repository administrators</legend>
          {members.map((member) => (
            <label className="check-row" key={member.userId}>
              <input
                type="checkbox"
                checked={administrators.includes(member.userId)}
                disabled={!canManage}
                onChange={() => toggleUser(setAdministrators, administrators, member.userId)}
              />
              @{member.username}
            </label>
          ))}
        </fieldset>
        <label htmlFor="default-permission">Default merge permissions</label>
        <select id="default-permission" value={permission} disabled={!canManage} onChange={(event) => setPermission(event.target.value as Repository["settings"]["defaultMergePermission"])}>
          <option value="ALL_MEMBERS">All organization members</option>
          <option value="ASSIGNED_USERS">Assigned users only</option>
          <option value="ADMINS_ONLY">Administrators only</option>
          <option value="NONE">Nobody</option>
        </select>
        <label className="check-row">
          <input type="checkbox" checked={auditLogging} disabled={!canManage} onChange={(event) => setAuditLogging(event.target.checked)} />
          Enable audit logging
        </label>
        {error && <p className="alert" role="alert">{error}</p>}
        {saved && <p className="success" role="status">Settings saved.</p>}
        {canManage && <button className="small-primary" disabled={busy}>{busy ? "Saving…" : "Save settings"}</button>}
      </form>
      {canManage && <button className="text-button danger" disabled={busy} onClick={() => void disconnect()}>Disconnect repository</button>}
    </section>
  );
}
