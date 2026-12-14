import SiGithub from "@icons-pack/react-simple-icons/icons/SiGithub";
import { ArrowRight, CircleAlert, LockKeyhole, RefreshCw } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { githubLoginUrl } from "../auth/api";

const messages = new Map([
  ["access_denied", "You canceled GitHub authorization. You can try again when you’re ready."],
  ["invalid_state", "This sign-in link has expired or was already used. Please start again."],
  ["invalid_callback", "GitHub sign-in was incomplete. Please start again."],
  ["authorization_expired", "Your session has ended. Please sign in again."],
  ["github_unavailable", "GitHub is temporarily unavailable. Please try again soon."],
  ["unauthorized", "Please sign in to view your dashboard."],
]);

export function Login({ error, retry }: { error?: string; retry?: () => void }) {
  const [params] = useSearchParams();
  const reason = error ?? params.get("error");
  return (
    <section className="panel login">
      <h1>Welcome back</h1>
      <p>Sign in to access your MergeGuard dashboard.</p>
      {(reason || retry) && (
        <div role="alert" className="alert">
          <CircleAlert size={18} aria-hidden />
          <div>
            {retry
              ? "We couldn’t check your session."
              : (messages.get(reason!) ?? "Sign-in failed. Please try again.")}
            {retry && (
              <button onClick={retry}>
                <RefreshCw size={13} aria-hidden /> Retry
              </button>
            )}
          </div>
        </div>
      )}
      <a className="primary" href={githubLoginUrl}>
        <SiGithub size={22} aria-hidden />
        Login with GitHub
        <ArrowRight size={19} aria-hidden />
      </a>
      <div className="notice">
        <LockKeyhole size={15} aria-hidden />
        <span>You’ll be redirected to GitHub to securely authorize your account.</span>
      </div>
    </section>
  );
}
