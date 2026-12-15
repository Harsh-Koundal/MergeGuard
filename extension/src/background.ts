import type {
  ExtensionResponse,
  ExtensionUser,
  GitHubPullRequestPage,
  MergeResponse,
  PullRequestContext,
} from "./protocol.js";

type StoredSession = { accessToken?: string; expiresAt?: string };

async function storedSession(): Promise<StoredSession> {
  return (await chrome.storage.session.get([
    "accessToken",
    "expiresAt",
  ])) as StoredSession;
}

async function clearSession() {
  await chrome.storage.session.remove(["accessToken", "expiresAt"]);
}

async function getToken(): Promise<string | null> {
  const session = await storedSession();
  if (
    !session.accessToken ||
    !session.expiresAt ||
    Date.parse(session.expiresAt) <= Date.now()
  ) {
    await clearSession();
    return null;
  }
  return session.accessToken;
}

async function responseJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    if (response.status === 401) await clearSession();
    throw Object.assign(new Error(body.error ?? "request_failed"), {
      status: response.status,
    });
  }
  return body as T;
}

async function authenticatedRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const token = await getToken();
  if (!token)
    throw Object.assign(new Error("extension_session_expired"), {
      status: 401,
    });
  const response = await fetch(__MG_API_ORIGIN__ + path, {
    ...init,
    credentials: "omit",
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body && { "Content-Type": "application/json" }),
      ...init.headers,
    },
  });
  return responseJson<T>(response);
}

async function connect(
  code: string,
): Promise<{ user: ExtensionUser; expiresAt: string }> {
  const response = await fetch(__MG_API_ORIGIN__ + "/extension/session", {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  const session = await responseJson<{
    accessToken: string;
    expiresAt: string;
    user: ExtensionUser;
  }>(response);
  await chrome.storage.session.set({
    accessToken: session.accessToken,
    expiresAt: session.expiresAt,
  });
  return { user: session.user, expiresAt: session.expiresAt };
}

async function context(
  page: GitHubPullRequestPage,
): Promise<PullRequestContext> {
  const query = new URLSearchParams({
    owner: page.owner,
    repo: page.repo,
    number: String(page.number),
  });
  const result = await authenticatedRequest<{ context: PullRequestContext }>(
    `/extension/pull-request?${query}`,
  );
  return result.context;
}

async function merge(
  repositoryId: string,
  number: number,
): Promise<MergeResponse> {
  if (
    !/^[a-f\d]{24}$/i.test(repositoryId) ||
    !Number.isSafeInteger(number) ||
    number < 1
  ) {
    throw new Error("invalid_pull_request");
  }
  return authenticatedRequest(
    `/repositories/${encodeURIComponent(repositoryId)}/pull-requests/${number}/merge`,
    {
      method: "POST",
      body: "{}",
    },
  );
}

async function handle(message: unknown): Promise<ExtensionResponse> {
  if (
    !message ||
    typeof message !== "object" ||
    !("type" in message) ||
    typeof message.type !== "string"
  ) {
    return { ok: false, error: "request_failed" };
  }
  try {
    switch (message.type) {
      case "connect": {
        const code = "code" in message ? message.code : undefined;
        if (typeof code !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(code))
          throw new Error("invalid_grant");
        return { ok: true, value: await connect(code) };
      }
      case "status": {
        if (!(await getToken()))
          return { ok: true, value: { connected: false } };
        const value = await authenticatedRequest<{
          user: ExtensionUser;
          expiresAt: string;
        }>("/extension/me");
        return { ok: true, value: { connected: true, ...value } };
      }
      case "context": {
        if (
          !("page" in message) ||
          !message.page ||
          typeof message.page !== "object"
        )
          throw new Error("invalid_page");
        const page = message.page as GitHubPullRequestPage;
        if (
          typeof page.owner !== "string" ||
          typeof page.repo !== "string" ||
          !Number.isSafeInteger(page.number)
        )
          throw new Error("invalid_page");
        return { ok: true, value: await context(page) };
      }
      case "merge": {
        const repositoryId =
          "repositoryId" in message ? message.repositoryId : undefined;
        const number = "number" in message ? message.number : undefined;
        if (typeof repositoryId !== "string" || typeof number !== "number")
          throw new Error("invalid_pull_request");
        return { ok: true, value: await merge(repositoryId, number) };
      }
      case "logout": {
        try {
          await authenticatedRequest<void>("/extension/logout", {
            method: "POST",
            body: "{}",
          });
        } finally {
          await clearSession();
        }
        return { ok: true, value: undefined };
      }
      default:
        return { ok: false, error: "request_failed" };
    }
  } catch (reason) {
    const error =
      reason instanceof Error ? reason : new Error("request_failed");
    const status = "status" in error ? error.status : undefined;
    if (status === 401 || error.message === "extension_session_expired") {
      return { ok: false, error: "expired" };
    }
    if (error instanceof TypeError) return { ok: false, error: "network" };
    return {
      ok: false,
      error: "request_failed",
      message: status === 403 ? "forbidden" : error.message,
    };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  void handle(message)
    .then(sendResponse)
    .catch(() => sendResponse({ ok: false, error: "network" }));
  return true;
});
