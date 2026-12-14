const backend = import.meta.env.BACKEND_URL;
export const githubLoginUrl = backend + "/auth/github";

export type Session = {
  user: { githubId: string; username: string; avatarUrl: string; profileUrl: string };
  expiresAt: string;
};

export type AuthState =
  | { status: "loading" }
  | { status: "anonymous"; error?: string; loggedOut?: boolean }
  | { status: "unavailable" }
  | { status: "authenticated"; session: Session };

export async function getSession(signal: AbortSignal): Promise<AuthState> {
  const response = await fetch(backend + "/auth/me", {
    credentials: "include",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (response.status === 401) {
    const { error } = await response.json();
    return { status: "anonymous", error: error === "authorization_expired" ? error : undefined };
  }
  if (!response.ok) return { status: "unavailable" };
  return { status: "authenticated", session: await response.json() };
}

export async function logout() {
  const response = await fetch(backend + "/auth/logout", {
    method: "POST",
    credentials: "include",
    headers: { "X-MergeGuard-CSRF": "1" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok && response.status !== 401) throw new Error("Logout failed");
}
