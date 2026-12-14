import { CircleHelp, X } from "lucide-react";
import { useRef } from "react";

export function Help() {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button className="help" onClick={() => dialog.current?.showModal()}>
        <CircleHelp size={17} aria-hidden /> Sign-in help
      </button>
      <dialog ref={dialog} aria-labelledby="help-title">
        <button aria-label="Close" className="close" onClick={() => dialog.current?.close()}>
          <X size={20} />
        </button>
        <h2 id="help-title">Sign-in help</h2>
        <h3>How do I sign in?</h3>
        <p>
          Choose Login with GitHub and authorize MergeGuard on GitHub. You’ll return to your
          dashboard automatically.
        </p>
        <h3>Is the sign-in link expired?</h3>
        <p>
          Start again from this page in the same browser. Allow cookies for MergeGuard and finish
          signing in within ten minutes.
        </p>
        <h3>Need a different account?</h3>
        <p>Switch accounts on GitHub before signing in to MergeGuard.</p>
      </dialog>
    </>
  );
}
