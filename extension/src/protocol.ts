export type GitHubPullRequestPage = {
  owner: string;
  repo: string;
  number: number;
};

export type ExtensionUser = {
  githubId: string;
  username: string;
  avatarUrl: string;
  profileUrl: string;
};

export type PullRequestContext = {
  connected: boolean;
  managed: boolean;
  repository?: { id: string; fullName: string; connectionStatus: string };
  permission: "OWNER" | "ADMIN" | "MERGE" | "REVIEW" | "VIEW" | null;
  canMerge: boolean;
  pullRequest?: {
    number: number;
    state: "open" | "closed";
    merged: boolean;
    draft: boolean;
    targetBranch: string;
  } | null;
  protectedTarget?: boolean;
  policy?: {
    protectedBranches: string[];
    requiredApprovals: number;
    requiredChecks: string[];
  } | null;
};

export type ExtensionResponse<T = unknown> =
  | { ok: true; value: T }
  | {
      ok: false;
      error: "not_connected" | "expired" | "network" | "request_failed";
      message?: string;
    };

export type MergeResponse = {
  merge: { merged: true; sha: string; targetBranch: string; auditId: string };
};
