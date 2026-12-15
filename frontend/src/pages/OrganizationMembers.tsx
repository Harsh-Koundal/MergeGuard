import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  organizations,
  type Organization,
  type OrganizationInvitation,
  type OrganizationMember,
} from "../auth/api";

export function OrganizationMembers() {
  const { organizationId = "" } = useParams();
  const [organization, setOrganization] = useState<Organization>();
  const [members, setMembers] = useState<OrganizationMember[]>([]);
  const [currentUserId, setCurrentUserId] = useState("");
  const [invitations, setInvitations] = useState<OrganizationInvitation[]>([]);
  const [username, setUsername] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const canManage =
    organization?.role === "OWNER" || organization?.role === "ADMIN";

  async function load() {
    setError("");
    try {
      const [org, list] = await Promise.all([
        organizations.details(organizationId),
        organizations.members(organizationId),
      ]);
      setOrganization(org.organization);
      setMembers(list.members);
      setCurrentUserId(list.currentUserId);
      if (
        org.organization.role === "OWNER" ||
        org.organization.role === "ADMIN"
      ) {
        setInvitations(
          (await organizations.invitations(organizationId)).invitations,
        );
      } else setInvitations([]);
    } catch {
      setError(
        "Could not load organization members. Check your access and try again.",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [organizationId]);

  async function invite(event: FormEvent) {
    event.preventDefault();
    setBusy("invite");
    setError("");
    try {
      await organizations.invite(organizationId, username.trim());
      setUsername("");
      await load();
    } catch (reason) {
      const code = reason instanceof Error ? reason.message : "";
      const messages: Record<string, string> = {
        user_not_found:
          "That GitHub username has not signed in to MergeGuard yet.",
        already_member: "That person is already an organization member.",
        already_invited:
          "There is already a pending invitation for that person.",
        ambiguous_username:
          "That username is ambiguous. Ask them to sign in to MergeGuard first.",
      };
      setError(
        messages[code] ??
          "Could not send the invitation. Check the GitHub username and try again.",
      );
    } finally {
      setBusy("");
    }
  }

  async function setRole(member: OrganizationMember, role: "ADMIN" | "MEMBER") {
    setBusy(member.userId);
    setError("");
    try {
      await organizations.updateMember(organizationId, member.userId, role);
      await load();
    } catch {
      setError("Could not update this member’s role.");
    } finally {
      setBusy("");
    }
  }

  async function removeMember(member: OrganizationMember) {
    setBusy(member.userId);
    setError("");
    try {
      await organizations.removeMember(organizationId, member.userId);
      await load();
    } catch {
      setError("Could not remove this member.");
    } finally {
      setBusy("");
    }
  }

  async function revoke(invitationId: string) {
    setBusy(invitationId);
    setError("");
    try {
      await organizations.revokeInvitation(organizationId, invitationId);
      await load();
    } catch {
      setError("Could not revoke this invitation.");
    } finally {
      setBusy("");
    }
  }

  if (loading)
    return (
      <section className="panel wide-panel" role="status">
        Loading members…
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
          <h1>{organization?.name} members</h1>
          <p>Manage organization membership and invitations.</p>
        </div>
        <span className="status">Your role: {organization?.role}</span>
      </div>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {!canManage && (
        <p className="notice">
          Only organization owners and admins can invite, change, or remove
          members.
        </p>
      )}

      <section className="management-section">
        <h2>
          Members <span className="quiet-count">{members.length}</span>
        </h2>
        <div className="member-list">
          {members.map((member) => (
            <article className="member-row" key={member.userId}>
              <div className="member-identity">
                {member.avatarUrl ? (
                  <img src={member.avatarUrl} alt="" width="38" height="38" />
                ) : (
                  <span className="avatar-placeholder" aria-hidden="true">
                    {member.username.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span>
                  <strong>@{member.username}</strong>
                  <small>
                    {member.joinedAt
                      ? `Joined ${new Date(member.joinedAt).toLocaleDateString()}`
                      : "Organization member"}
                  </small>
                </span>
              </div>
              <span className={`status role-${member.role.toLowerCase()}`}>
                {member.role}
              </span>
              {canManage &&
                member.role !== "OWNER" &&
                member.userId !== currentUserId && (
                  <div className="row-actions">
                    <label
                      className="sr-only"
                      htmlFor={`role-${member.userId}`}
                    >
                      Role for @{member.username}
                    </label>
                    <select
                      id={`role-${member.userId}`}
                      value={member.role}
                      disabled={busy === member.userId}
                      onChange={(event) =>
                        void setRole(
                          member,
                          event.target.value as "ADMIN" | "MEMBER",
                        )
                      }
                    >
                      <option value="MEMBER">Member</option>
                      <option value="ADMIN">Admin</option>
                    </select>
                    <button
                      className="text-button danger"
                      disabled={busy === member.userId}
                      onClick={() => void removeMember(member)}
                    >
                      Remove
                    </button>
                  </div>
                )}
            </article>
          ))}
          {!members.length && <p>No members found.</p>}
        </div>
      </section>

      {canManage && (
        <>
          <form
            className="create-org invite-form"
            onSubmit={(event) => void invite(event)}
          >
            <label htmlFor="invite-username">Invite a GitHub username</label>
            <div className="form-row">
              <input
                id="invite-username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="off"
                minLength={1}
                maxLength={39}
                pattern="[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}"
                required
                placeholder="octocat"
              />
              <button className="small-primary" disabled={busy === "invite"}>
                {busy === "invite" ? "Sending…" : "Send invite"}
              </button>
            </div>
            <small className="form-hint">
              The person must sign in to MergeGuard before you can invite them.
            </small>
          </form>
          <section className="management-section">
            <h2>
              Pending invitations{" "}
              <span className="quiet-count">{invitations.length}</span>
            </h2>
            {invitations.map((invitation) => (
              <div className="repository-row" key={invitation.id}>
                <span>
                  <strong>@{invitation.recipient.username}</strong>
                  <small>
                    Expires{" "}
                    {new Date(invitation.expiresAt).toLocaleDateString()}
                  </small>
                </span>
                <button
                  className="text-button danger"
                  disabled={busy === invitation.id}
                  onClick={() => void revoke(invitation.id)}
                >
                  Revoke
                </button>
              </div>
            ))}
            {!invitations.length && <p>No pending invitations.</p>}
          </section>
        </>
      )}
    </section>
  );
}
