const backend = import.meta.env.BACKEND_URL;
export const githubLoginUrl = backend + "/auth/github";
export { backend };

export type Session = {
  user: {
    githubId: string;
    username: string;
    avatarUrl: string;
    profileUrl: string;
  };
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
    return {
      status: "anonymous",
      error: error === "authorization_expired" ? error : undefined,
    };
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

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(backend + path, {
    ...init,
    credentials: "include",
    cache: "no-store",
    headers: {
      ...(init.body && { "Content-Type": "application/json" }),
      ...(init.method && init.method !== "GET" && { "X-MergeGuard-CSRF": "1" }),
      ...init.headers,
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => undefined);
    throw new Error(body?.error ?? "request_failed");
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export type Organization = {
  id: string;
  name: string;
  slug: string;
  role: "OWNER" | "ADMIN" | "MEMBER";
};

export type GitHubPerson = {
  userId: string;
  username: string;
  githubId?: string;
  avatarUrl?: string;
  profileUrl?: string;
};

export type OrganizationMember = GitHubPerson & {
  role: "OWNER" | "ADMIN" | "MEMBER";
  joinedAt?: string;
};

export type OrganizationInvitation = {
  id: string;
  recipient: GitHubPerson;
  expiresAt: string;
  createdAt: string;
};

export type OrganizationOverview = {
  organization: Organization;
  counts: {
    repositories: number;
    members: number;
    installations: number;
    openPullRequests: number;
    recentMerges: number;
  };
};

export type PullRequestActivity = {
  number: number;
  authorGithubId: string;
  authorLogin: string;
  sourceBranch: string;
  targetBranch: string;
  state: "open" | "closed";
  merged: boolean;
  draft: boolean;
  headSha: string;
  htmlUrl: string;
  githubUpdatedAt: string | null;
  repository: { _id: string; fullName: string; htmlUrl: string };
};

export type AuditLog = {
  id: string;
  action: "MERGE_REQUEST";
  requestingUser: GitHubPerson | null;
  repositoryId: string;
  repositoryName: string;
  pullRequestNumber: number;
  authorization: "PENDING" | "AUTHORIZED" | "DENIED";
  denialReason: string | null;
  mergeResult: "PENDING" | "NOT_ATTEMPTED" | "MERGED" | "FAILED";
  failureReason: string | null;
  mergedSha: string | null;
  createdAt: string;
};

export type InvitationInboxItem = {
  id: string;
  organization: { name: string; slug: string; logoUrl: string | null };
  inviter: GitHubPerson;
  expiresAt: string;
  token: string;
};

export type Repository = {
  id: string;
  githubRepositoryId: number;
  name: string;
  fullName: string;
  ownerLogin: string;
  description: string | null;
  isPrivate: boolean;
  defaultBranch: string | null;
  htmlUrl: string;
  installationId: number;
  organizationId: string;
  connectionStatus: "connected" | "access_removed" | "installation_revoked";
  settings: {
    mergeGuardEnabled: boolean;
    protectedBranches: string[];
    mergeUsers: string[];
    reviewUsers: string[];
    administrators: string[];
    defaultMergePermission:
      "ALL_MEMBERS" | "ASSIGNED_USERS" | "ADMINS_ONLY" | "NONE";
    auditLogging: boolean;
    requiredApprovals: number;
    requiredChecks: string[];
  };
};

export type GitHubInstallation = {
  installationId: number;
  accountId: number;
  accountLogin: string;
  accountType: "User" | "Organization";
  repositorySelection: "all" | "selected";
  status: "available" | "active" | "revoked";
};

export const organizations = {
  async list() {
    return api<{
      organizations: Organization[];
      userId: string;
      pendingCount: number;
    }>("/organizations");
  },
  async create(name: string) {
    return api<{ organization: Organization }>("/organizations", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  },
  async details(id: string) {
    return api<{ organization: Organization }>(
      `/organizations/${encodeURIComponent(id)}`,
    );
  },
  async members(id: string) {
    return api<{ members: OrganizationMember[]; currentUserId: string }>(
      `/organizations/${encodeURIComponent(id)}/members`,
    );
  },
  async overview(id: string) {
    return api<OrganizationOverview>(
      `/organizations/${encodeURIComponent(id)}/overview`,
    );
  },
  async updateMember(id: string, userId: string, role: "ADMIN" | "MEMBER") {
    return api<void>(
      `/organizations/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ role }),
      },
    );
  },
  async removeMember(id: string, userId: string) {
    return api<void>(
      `/organizations/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`,
      { method: "DELETE" },
    );
  },
  async invitations(id: string) {
    return api<{ invitations: OrganizationInvitation[] }>(
      `/organizations/${encodeURIComponent(id)}/invitations`,
    );
  },
  async invite(id: string, username: string) {
    return api<{ invitation: OrganizationInvitation }>(
      `/organizations/${encodeURIComponent(id)}/invitations`,
      {
        method: "POST",
        body: JSON.stringify({ username }),
      },
    );
  },
  async revokeInvitation(id: string, invitationId: string) {
    return api<void>(
      `/organizations/${encodeURIComponent(id)}/invitations/${encodeURIComponent(invitationId)}`,
      { method: "DELETE" },
    );
  },
  async inbox() {
    return api<{ invitations: InvitationInboxItem[] }>(
      "/organizations/invitations/inbox",
    );
  },
  async respondInvitation(token: string, accept: boolean) {
    return api<{ organizationId: string }>(
      `/organizations/invitations/${accept ? "respond" : "decline"}`,
      {
        method: "POST",
        body: JSON.stringify({ token }),
      },
    );
  },
  async pullRequests(id: string) {
    return api<{ pullRequests: PullRequestActivity[] }>(
      `/organizations/${encodeURIComponent(id)}/pull-requests`,
    );
  },
  async auditLogs(id: string) {
    return api<{ auditLogs: AuditLog[] }>(
      `/organizations/${encodeURIComponent(id)}/audit-logs`,
    );
  },
  async extensionGrant() {
    return api<{ grant: { code: string; expiresAt: string } }>(
      "/extension/grants",
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },
};

export const repositoryApi = {
  async list(organizationId: string) {
    return api<{ repositories: Repository[] }>(
      `/github/organizations/${encodeURIComponent(organizationId)}/repositories`,
    );
  },
  async installations(organizationId: string) {
    return api<{ installations: GitHubInstallation[] }>(
      `/github/installations?organizationId=${encodeURIComponent(organizationId)}`,
    );
  },
  async available(organizationId: string, installationId: number) {
    return api<{
      repositories: Array<{
        githubRepositoryId: number;
        name: string;
        fullName: string;
        description: string | null;
        isPrivate: boolean;
        defaultBranch: string | null;
        htmlUrl: string;
        connected: boolean;
      }>;
    }>(
      `/github/installations/${installationId}/repositories?organizationId=${encodeURIComponent(organizationId)}`,
    );
  },
  async connect(
    organizationId: string,
    installationId: number,
    githubRepositoryId: number,
  ) {
    return api<{ repository: Repository }>(
      `/github/organizations/${encodeURIComponent(organizationId)}/repositories`,
      {
        method: "POST",
        body: JSON.stringify({ installationId, githubRepositoryId }),
      },
    );
  },
  async details(id: string) {
    return api<{ repository: Repository }>(
      `/github/repositories/${encodeURIComponent(id)}`,
    );
  },
  async disconnect(id: string) {
    return api<void>(`/github/repositories/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },
  async updateSettings(id: string, settings: Partial<Repository["settings"]>) {
    return api<{ repository: Repository }>(
      `/github/repositories/${encodeURIComponent(id)}/settings`,
      {
        method: "PATCH",
        body: JSON.stringify(settings),
      },
    );
  },
  async mergePullRequest(id: string, number: number) {
    return api<{
      merge: {
        merged: true;
        sha: string;
        targetBranch: string;
        auditId: string;
      };
    }>(
      `/repositories/${encodeURIComponent(id)}/pull-requests/${number}/merge`,
      { method: "POST", body: JSON.stringify({}) },
    );
  },
  async sync(id: string) {
    return api<{ repository: Repository }>(
      `/github/repositories/${encodeURIComponent(id)}/sync`,
      {
        method: "POST",
      },
    );
  },
};
