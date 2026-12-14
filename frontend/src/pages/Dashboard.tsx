import { ArrowUpRight, Clock3, FolderGit2, LogOut } from "lucide-react";
import { Link } from "react-router-dom";
import type { Session } from "../auth/api";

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
  return (
    <section className="panel dashboard">
      <h1>Dashboard</h1>
      <p>You’re signed in with GitHub.</p>
      <a className="identity" href={user.profileUrl} target="_blank" rel="noreferrer">
        <img src={user.avatarUrl} alt="" width="52" height="52" />
        <span>
          <strong>@{user.username}</strong>View GitHub profile
        </span>
        <ArrowUpRight size={19} aria-hidden />
      </a>
      <div className="notice">
        <Clock3 size={16} aria-hidden />
        Session ends{" "}
        <time dateTime={expiresAt}>
          {new Date(expiresAt).toLocaleString(undefined, {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </time>
      </div>
      <Link className="primary" to="/organizations">
        <FolderGit2 size={18} aria-hidden /> Manage repositories <ArrowUpRight size={16} aria-hidden />
      </Link>
      {logoutFailed && (
        <p role="alert" className="alert">
          Couldn’t log out. Check your connection and try again.
        </p>
      )}
      <button className="secondary" onClick={signOut} disabled={loggingOut}>
        <LogOut size={17} aria-hidden /> {loggingOut ? "Logging out…" : "Log out"}
      </button>
    </section>
  );
}
