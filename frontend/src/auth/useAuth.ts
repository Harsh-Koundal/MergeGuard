import { useCallback, useEffect, useRef, useState } from "react";
import { getSession, logout, type AuthState } from "./api";

export function useAuth() {
  const [auth, setAuth] = useState<AuthState>({ status: "loading" });
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);
  const active = useRef<AbortController | null>(null);

  const checkSession = useCallback(async (showLoading = true) => {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    if (showLoading) setAuth({ status: "loading" });
    try {
      const state = await getSession(request.signal);
      if (!request.signal.aborted) setAuth(state);
    } catch {
      if (!request.signal.aborted) setAuth({ status: "unavailable" });
    }
  }, []);

  useEffect(() => {
    void checkSession();
    return () => active.current?.abort();
  }, [checkSession]);

  useEffect(() => {
    if (loggingOut) return;
    function onRestore(event: PageTransitionEvent) {
      if (event.persisted) void checkSession();
    }
    function onFocus() {
      if (auth.status === "authenticated") void checkSession(false);
    }
    window.addEventListener("pageshow", onRestore);
    window.addEventListener("focus", onFocus);
    let expiry: number | undefined;
    if (auth.status === "authenticated") {
      expiry = window.setTimeout(
        () => {
          active.current?.abort();
          setAuth({ status: "anonymous", error: "authorization_expired" });
        },
        Date.parse(auth.session.expiresAt) - Date.now(),
      );
    }
    return () => {
      window.removeEventListener("pageshow", onRestore);
      window.removeEventListener("focus", onFocus);
      window.clearTimeout(expiry);
    };
  }, [auth, checkSession, loggingOut]);

  async function signOut() {
    active.current?.abort();
    setLoggingOut(true);
    setLogoutFailed(false);
    try {
      await logout();
      setAuth({ status: "anonymous", loggedOut: true });
    } catch {
      setLogoutFailed(true);
    } finally {
      setLoggingOut(false);
    }
  }

  return { auth, checkSession, signOut, loggingOut, logoutFailed };
}
