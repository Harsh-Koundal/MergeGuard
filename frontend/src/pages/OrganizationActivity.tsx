import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  organizations,
  type AuditLog,
  type Organization,
  type PullRequestActivity,
} from "../auth/api";

export function OrganizationActivity() {
  const { organizationId = "" } = useParams();
  const [organization, setOrganization] = useState<Organization>();
  const [pullRequests, setPullRequests] = useState<PullRequestActivity[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      organizations.details(organizationId),
      organizations.pullRequests(organizationId),
      organizations.auditLogs(organizationId),
    ])
      .then(([org, prs, audit]) => {
        if (!active) return;
        setOrganization(org.organization);
        setPullRequests(prs.pullRequests);
        setAuditLogs(audit.auditLogs);
      })
      .catch(() => {
        if (active)
          setError(
            "Could not load activity. Check your organization access and try again.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [organizationId]);

  if (loading)
    return (
      <section className="panel wide-panel" role="status">
        Loading activity…
      </section>
    );
  return (
    <section className="panel wide-panel">
      <Link
        to={`/organizations/${organizationId}/repositories`}
        className="back-link"
      >
        ← Repositories
      </Link>
      <div className="page-heading">
        <div>
          <h1>{organization?.name} activity</h1>
          <p>Pull request updates and MergeGuard merge decisions.</p>
        </div>
      </div>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <section className="management-section">
        <div className="section-title">
          <h2>Pull requests</h2>
          <span className="quiet-count">Latest {pullRequests.length}</span>
        </div>
        {!pullRequests.length && (
          <p>
            No pull request events have been received for connected
            repositories.
          </p>
        )}
        <div className="activity-list">
          {pullRequests.map((pr) => (
            <article
              className="activity-card"
              key={`${pr.repository._id}-${pr.number}`}
            >
              <div className="activity-main">
                <div className="activity-title">
                  <a href={pr.htmlUrl} target="_blank" rel="noreferrer">
                    <strong>
                      {pr.repository.fullName} #{pr.number}
                    </strong>
                  </a>
                  <span
                    className={`status ${pr.merged ? "status-active" : pr.state === "open" ? "status-connected" : ""}`}
                  >
                    {pr.merged ? "merged" : pr.state}
                    {pr.draft ? " · draft" : ""}
                  </span>
                </div>
                <p>
                  <code>{pr.sourceBranch}</code> →{" "}
                  <code>{pr.targetBranch}</code> · opened by @{pr.authorLogin}
                </p>
              </div>
              <small>
                {pr.githubUpdatedAt
                  ? new Date(pr.githubUpdatedAt).toLocaleString()
                  : "Update time unavailable"}
              </small>
            </article>
          ))}
        </div>
      </section>
      <section className="management-section">
        <div className="section-title">
          <h2>Audit log</h2>
          <span className="quiet-count">Latest {auditLogs.length}</span>
        </div>
        {!auditLogs.length && (
          <p>No MergeGuard merge requests have been recorded.</p>
        )}
        <div className="audit-list">
          {auditLogs.map((entry) => (
            <article className="audit-row" key={entry.id}>
              <div className="audit-summary">
                <span className="audit-action">
                  {entry.authorization === "DENIED"
                    ? "Merge denied"
                    : entry.mergeResult === "MERGED"
                      ? "Pull request merged"
                      : entry.mergeResult === "FAILED"
                        ? "Merge failed"
                        : "Merge requested"}
                </span>
                <span>
                  {entry.repositoryName} #{entry.pullRequestNumber}
                </span>
                <span>by @{entry.requestingUser?.username ?? "unknown"}</span>
              </div>
              <div className="audit-meta">
                <span
                  className={`status ${entry.authorization === "DENIED" || entry.mergeResult === "FAILED" ? "status-revoked" : entry.mergeResult === "MERGED" ? "status-active" : ""}`}
                >
                  {entry.authorization.toLowerCase()} ·{" "}
                  {entry.mergeResult.toLowerCase()}
                </span>
                <time dateTime={entry.createdAt}>
                  {new Date(entry.createdAt).toLocaleString()}
                </time>
              </div>
              {(entry.denialReason || entry.failureReason) && (
                <small className="audit-reason">
                  {(entry.denialReason ?? entry.failureReason)?.replaceAll(
                    "_",
                    " ",
                  )}
                </small>
              )}
            </article>
          ))}
        </div>
      </section>
    </section>
  );
}
