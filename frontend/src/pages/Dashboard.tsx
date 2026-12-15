import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Clock3,
  Copy,
  Download,
  FolderGit2,
  GitBranch,
  LogOut,
  Users,
} from "lucide-react";
import { Link } from "react-router-dom";
import {
  organizations,
  type InvitationInboxItem,
  type Organization,
  type OrganizationOverview,
  type Session,
} from "../auth/api";

type Props = {
  session: Session;
  signOut: () => void;
  loggingOut: boolean;
  logoutFailed: boolean;
};

export function Dashboard({
  session: { user, expiresAt },
  signOut,
  loggingOut,
  logoutFailed,
}: Props) {
  const [items, setItems] = useState<Organization[]>([]);
  const [overviews, setOverviews] = useState<
    Record<string, OrganizationOverview["counts"]>
  >({});
  const [inbox, setInbox] = useState<InvitationInboxItem[]>([]);
  const [grant, setGrant] = useState<{ code: string; expiresAt: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  async function load() {
    try {
      const [list, pending] = await Promise.all([
        organizations.list(),
        organizations.inbox(),
      ]);
      setItems(list.organizations);
      setInbox(pending.invitations);
      const results = await Promise.all(
        list.organizations.map(async (org) => {
          try {
            const overview = await organizations.overview(org.id);
            return [org.id, overview.counts] as const;
          } catch {
            return [org.id, undefined] as const;
          }
        }),
      );
      setOverviews(
        Object.fromEntries(results.filter((entry) => entry[1])) as Record<
          string,
          OrganizationOverview["counts"]
        >,
      );
      setError("");
    } catch {
      setError("Could not load your organizations or invitations.");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function respond(token: string, accept: boolean) {
    setBusy(token);
    setError("");
    try {
      await organizations.respondInvitation(token, accept);
      await load();
    } catch {
      setError(
        "That invitation expired or is no longer available. Refresh the dashboard and try again.",
      );
    } finally {
      setBusy("");
    }
  }

  async function createGrant() {
    setBusy("grant");
    setError("");
    try {
      setGrant((await organizations.extensionGrant()).grant);
    } catch (reason) {
      setError(
        reason instanceof Error && reason.message === "extension_not_configured"
          ? "The Chrome extension is not enabled on this MergeGuard server. Set CHROME_EXTENSION_ID after loading the extension in Chrome."
          : "Could not create an extension code. Your session may have expired.",
      );
    } finally {
      setBusy("");
    }
  }

  async function copyGrant() {
    if (!grant) return;
    try {
      await navigator.clipboard.writeText(grant.code);
    } catch {
      setError(
        "Clipboard access failed. Select and copy the extension code manually.",
      );
    }
  }

  return (
    <section className="panel wide-panel dashboard-home">
      <div className="page-heading">
        <div>
          <h1>Dashboard</h1>
          <p>Your MergeGuard organizations and GitHub connection.</p>
        </div>
        <Link className="small-primary" to="/organizations">
          Manage organizations
        </Link>
      </div>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <a
        className="identity"
        href={user.profileUrl}
        target="_blank"
        rel="noreferrer"
      >
        <img src={user.avatarUrl} alt="" width="52" height="52" />
        <span>
          <strong>@{user.username}</strong>
          <span className="connected-copy">
            <GitBranch size={14} aria-hidden /> GitHub account connected · View
            GitHub profile
          </span>
        </span>
        <ArrowUpRight size={19} aria-hidden />
      </a>
      <div className="notice">
        <Clock3 size={16} aria-hidden /> Session ends{" "}
        <time dateTime={expiresAt}>
          {new Date(expiresAt).toLocaleString(undefined, {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </time>
      </div>

      <section
        className="dashboard-section"
        aria-labelledby="organizations-heading"
      >
        <div className="section-title">
          <h2 id="organizations-heading">Organizations</h2>
          <Link to="/organizations">View all →</Link>
        </div>
        {!items.length ? (
          <p>
            No organizations yet. Create one to connect a GitHub installation.
          </p>
        ) : (
          <div className="dashboard-org-grid">
            {items.map((org) => {
              const counts = overviews[org.id];
              return (
                <article className="dashboard-org" key={org.id}>
                  <div className="dashboard-org-head">
                    <span>
                      <strong>{org.name}</strong>
                      <small>{org.role}</small>
                    </span>
                    <span className="org-icon">
                      <FolderGit2 size={19} aria-hidden />
                    </span>
                  </div>
                  <div className="mini-stats">
                    <span>
                      <strong>{counts?.repositories ?? "—"}</strong>{" "}
                      repositories
                    </span>
                    <span>
                      <strong>{counts?.openPullRequests ?? "—"}</strong> open
                      PRs
                    </span>
                    <span>
                      <strong>{counts?.members ?? "—"}</strong> members
                    </span>
                  </div>
                  <div className="dashboard-org-links">
                    <Link to={`/organizations/${org.id}/repositories`}>
                      Repositories
                    </Link>
                    <Link to={`/organizations/${org.id}/members`}>Members</Link>
                    <Link to={`/organizations/${org.id}/activity`}>
                      Activity
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section
        className="dashboard-section"
        aria-labelledby="invitations-heading"
      >
        <div className="section-title">
          <h2 id="invitations-heading">Invitations</h2>
          <span className="quiet-count">{inbox.length} pending</span>
        </div>
        {!inbox.length ? (
          <p>You have no pending organization invitations.</p>
        ) : (
          inbox.map((item) => (
            <div className="repository-row invitation-row" key={item.id}>
              <span>
                <strong>{item.organization.name}</strong>
                <small>
                  Invited by @{item.inviter.username} · expires{" "}
                  {new Date(item.expiresAt).toLocaleDateString()}
                </small>
              </span>
              <div className="row-actions">
                <button
                  className="small-primary"
                  disabled={busy === item.token}
                  onClick={() => void respond(item.token, true)}
                >
                  Accept
                </button>
                <button
                  className="text-button"
                  disabled={busy === item.token}
                  onClick={() => void respond(item.token, false)}
                >
                  Decline
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      <section
        className="dashboard-section extension-setup"
        aria-labelledby="extension-heading"
        id="chrome-extension"
      >
        <div className="section-title">
          <h2 id="extension-heading">Chrome extension</h2>
          <span className="quiet-count">Manifest V3</span>
        </div>
        <p>
          Connect the GitHub companion with a short lived one time code. The
          extension uses MergeGuard permissions and never receives a GitHub App
          installation token.
        </p>
        {grant ? (
          <div className="grant-code">
            <label htmlFor="extension-code">
              One time setup code · expires{" "}
              {new Date(grant.expiresAt).toLocaleTimeString()}
            </label>
            <div className="form-row">
              <input id="extension-code" readOnly value={grant.code} />
              <button
                className="small-primary"
                onClick={() => void copyGrant()}
              >
                <Copy size={15} aria-hidden /> Copy
              </button>
            </div>
          </div>
        ) : (
          <button
            className="small-primary"
            disabled={busy === "grant"}
            onClick={() => void createGrant()}
          >
            <Download size={15} aria-hidden />{" "}
            {busy === "grant" ? "Creating code…" : "Generate setup code"}
          </button>
        )}
      </section>

      <div className="dashboard-bottom-actions">
        <Link to="/organizations">
          <Users size={17} aria-hidden /> Organizations
        </Link>
        {logoutFailed && (
          <p role="alert" className="alert">
            Couldn’t log out. Check your connection and try again.
          </p>
        )}
        <button className="secondary" onClick={signOut} disabled={loggingOut}>
          <LogOut size={17} aria-hidden />{" "}
          {loggingOut ? "Logging out…" : "Log out"}
        </button>
      </div>
    </section>
  );
}
