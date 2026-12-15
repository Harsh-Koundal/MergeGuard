import { createAppAuth } from "@octokit/auth-app";
import { Octokit } from "@octokit/rest";
import { z } from "zod";
import type { Config } from "../config/env.js";
import { HttpError } from "../utils/errors.js";

const account = z.object({
  id: z.number().int().positive(),
  login: z.string().min(1).max(255),
  type: z.enum(["User", "Organization"]),
});
const installation = z.object({
  id: z.number().int().positive(),
  app_id: z.number().int().positive(),
  account,
  repository_selection: z.enum(["all", "selected"]),
});
const repository = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1).max(100),
  full_name: z.string().min(1).max(255),
  owner: z.object({ login: z.string().min(1).max(255) }),
  description: z.string().max(500).nullable(),
  private: z.boolean(),
  default_branch: z.string().max(255).nullable(),
  html_url: z
    .url({ protocol: /^https$/ })
    .refine((value) => new URL(value).origin === "https://github.com"),
});
const pullRequest = z.object({
  state: z.enum(["open", "closed"]),
  merged: z.boolean(),
  mergeable: z.boolean().nullable(),
  mergeable_state: z.string(),
  user: z.object({ id: z.number().int().positive() }),
  base: z.object({
    ref: z.string().min(1).max(255),
    repo: z.object({ id: z.number().int().positive() }),
  }),
  head: z.object({ sha: z.string().min(1).max(100) }),
});
const pullRequestContext = z.object({
  state: z.enum(["open", "closed"]),
  merged: z.boolean(),
  draft: z.boolean(),
  base: z.object({
    ref: z.string().min(1).max(255),
    repo: z.object({ id: z.number().int().positive() }),
  }),
});
const branchProtection = z.object({
  enforce_admins: z.object({ enabled: z.boolean() }).nullable(),
  required_status_checks: z
    .object({
      contexts: z.array(z.string()),
      checks: z
        .array(
          z.object({
            context: z.string(),
            app_id: z.number().int().nullable(),
          }),
        )
        .optional()
        .default([]),
    })
    .nullable(),
  required_pull_request_reviews: z
    .object({
      required_approving_review_count: z.number().int().min(0).max(6),
      bypass_pull_request_allowances: z
        .object({
          users: z.array(z.unknown()).optional().default([]),
          teams: z.array(z.unknown()).optional().default([]),
          apps: z.array(z.unknown()).optional().default([]),
        })
        .nullable()
        .optional(),
    })
    .nullable(),
  restrictions: z
    .object({
      users: z.array(z.unknown()),
      teams: z.array(z.unknown()),
      apps: z.array(z.object({ slug: z.string() })),
    })
    .nullable(),
});
const review = z.object({
  state: z.enum([
    "APPROVED",
    "CHANGES_REQUESTED",
    "COMMENTED",
    "DISMISSED",
    "PENDING",
  ]),
  user: z.object({ id: z.number().int().positive() }),
  submitted_at: z.string().datetime().nullable(),
});
const checkRun = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  started_at: z.string().datetime().nullable(),
  completed_at: z.string().datetime().nullable(),
});
const commitStatus = z.object({
  context: z.string(),
  state: z.string(),
  updated_at: z.string().datetime(),
});

export type GitHubRepository = {
  githubRepositoryId: number;
  name: string;
  fullName: string;
  ownerLogin: string;
  description: string | null;
  isPrivate: boolean;
  defaultBranch: string | null;
  htmlUrl: string;
};

function failure(error: unknown, notFound: string): never {
  if (error instanceof HttpError) throw error;
  if (error && typeof error === "object" && "status" in error) {
    if (error.status === 404) throw new HttpError(404, notFound);
    if (error.status === 401 || error.status === 403)
      throw new HttpError(403, "installation_access_denied");
  }
  throw new HttpError(502, "github_unavailable");
}

function githubStatus(error: unknown) {
  return error && typeof error === "object" && "status" in error
    ? error.status
    : undefined;
}

function requestFailure(
  error: unknown,
  notFound: string,
  denied = "github_permissions_missing",
): never {
  if (error instanceof HttpError) throw error;
  const status = githubStatus(error);
  if (status === 404) throw new HttpError(409, notFound);
  if (status === 401 || status === 403) throw new HttpError(403, denied);
  throw new HttpError(502, "github_unavailable");
}

export function githubAppService(
  config: Config,
  request: typeof fetch = fetch,
) {
  const app = new Octokit({
    authStrategy: createAppAuth,
    auth: {
      appId: config.GITHUB_APP_ID,
      privateKey: config.GITHUB_APP_PRIVATE_KEY,
    },
    request: { fetch: request },
  });
  const appAuth = createAppAuth({
    appId: config.GITHUB_APP_ID,
    privateKey: config.GITHUB_APP_PRIVATE_KEY,
    request: app.request,
  });

  function userClient(token: string) {
    return new Octokit({ auth: token, request: { fetch: request } });
  }

  async function installationClient(installationId: number) {
    await appInstallation(installationId);
    try {
      const { token } = await appAuth({ type: "installation", installationId });
      return new Octokit({ auth: token, request: { fetch: request } });
    } catch (error) {
      failure(error, "installation_revoked");
    }
  }

  async function appInstallation(installationId: number) {
    try {
      const { data } = await app.request(
        "GET /app/installations/{installation_id}",
        {
          installation_id: installationId,
        },
      );
      const parsed = installation.safeParse(data);
      if (
        !parsed.success ||
        String(parsed.data.app_id) !== config.GITHUB_APP_ID
      ) {
        throw new HttpError(404, "installation_not_found");
      }
      return parsed.data;
    } catch (error) {
      failure(error, "installation_revoked");
    }
  }

  return {
    installationUrl(state: string) {
      const url = new URL(
        `https://github.com/apps/${encodeURIComponent(config.GITHUB_APP_SLUG)}/installations/new`,
      );
      url.searchParams.set("state", state);
      return url.toString();
    },

    async listUserInstallations(token: string) {
      try {
        const client = userClient(token);
        const items: unknown[] = [];
        for (let page = 1; page <= 10; page++) {
          const { data } = await client.request("GET /user/installations", {
            per_page: 100,
            page,
          });
          items.push(...data.installations);
          if (data.installations.length < 100) break;
          if (page === 10)
            throw new HttpError(502, "github_response_too_large");
        }
        return items.flatMap((item) => {
          const parsed = installation.safeParse(item);
          return parsed?.success &&
            String(parsed.data.app_id) === config.GITHUB_APP_ID
            ? [parsed.data]
            : [];
        });
      } catch (error) {
        failure(error, "installation_not_found");
      }
    },

    async validateInstallation(token: string, installationId: number) {
      try {
        const { data } = await userClient(token).request(
          "GET /user/installations/{installation_id}",
          { installation_id: installationId },
        );
        const authorized = installation.safeParse(data);
        if (
          !authorized.success ||
          String(authorized.data.app_id) !== config.GITHUB_APP_ID
        ) {
          throw new HttpError(403, "installation_access_denied");
        }
        const installed = await appInstallation(installationId);
        if (
          authorized.data.account.id !== installed.account.id ||
          authorized.data.account.login.toLowerCase() !==
            installed.account.login.toLowerCase()
        ) {
          throw new HttpError(403, "installation_access_denied");
        }
        return installed;
      } catch (error) {
        failure(error, "installation_access_denied");
      }
    },

    async repositories(installationId: number): Promise<GitHubRepository[]> {
      try {
        const { token } = await appAuth({
          type: "installation",
          installationId,
        });
        const client = new Octokit({
          auth: token,
          request: { fetch: request },
        });
        const items: unknown[] = [];
        for (let page = 1; page <= 100; page++) {
          const { data } = await client.request(
            "GET /installation/repositories",
            {
              per_page: 100,
              page,
            },
          );
          items.push(...data.repositories);
          if (data.repositories.length < 100) break;
          if (page === 100)
            throw new HttpError(502, "github_response_too_large");
        }
        return items.map((item) => {
          const parsed = repository.safeParse(item);
          if (!parsed.success) throw new HttpError(502, "github_unavailable");
          return {
            githubRepositoryId: parsed.data.id,
            name: parsed.data.name,
            fullName: parsed.data.full_name,
            ownerLogin: parsed.data.owner.login,
            description: parsed.data.description,
            isPrivate: parsed.data.private,
            defaultBranch: parsed.data.default_branch,
            htmlUrl: parsed.data.html_url,
          };
        });
      } catch (error) {
        failure(error, "installation_revoked");
      }
    },

    async pullRequestContext(
      installationId: number,
      owner: string,
      repo: string,
      pullNumber: number,
      expectedRepositoryId: number,
    ) {
      const client = await installationClient(installationId);
      try {
        const { data } = await client.request(
          "GET /repos/{owner}/{repo}/pulls/{pull_number}",
          {
            owner,
            repo,
            pull_number: pullNumber,
          },
        );
        const parsed = pullRequestContext.safeParse(data);
        if (!parsed.success) throw new HttpError(502, "github_unavailable");
        if (parsed.data.base.repo.id !== expectedRepositoryId) {
          throw new HttpError(409, "pull_request_repository_mismatch");
        }
        return {
          number: pullNumber,
          state: parsed.data.state,
          merged: parsed.data.merged,
          draft: parsed.data.draft,
          targetBranch: parsed.data.base.ref,
        };
      } catch (error) {
        requestFailure(error, "pull_request_not_found");
      }
    },

    async mergePullRequest(
      installationId: number,
      owner: string,
      repo: string,
      pullNumber: number,
      expectedRepositoryId: number,
      policy: {
        appSlug: string;
        requiredApprovals: number;
        requiredChecks: string[];
        protectedBranches: string[];
      },
    ) {
      const client = await installationClient(installationId);
      let rawPull: unknown;
      try {
        const { data } = await client.request(
          "GET /repos/{owner}/{repo}/pulls/{pull_number}",
          {
            owner,
            repo,
            pull_number: pullNumber,
          },
        );
        rawPull = data;
      } catch (error) {
        requestFailure(error, "pull_request_not_found");
      }
      const pr = pullRequest.safeParse(rawPull);
      if (!pr.success) throw new HttpError(502, "github_unavailable");
      if (pr.data.base.repo.id !== expectedRepositoryId) {
        throw new HttpError(409, "pull_request_repository_mismatch");
      }
      if (pr.data.state !== "open" || pr.data.merged)
        throw new HttpError(409, "pull_request_closed");
      if (!policy.protectedBranches.includes(pr.data.base.ref)) {
        throw new HttpError(409, "invalid_target_branch");
      }

      let protectionData: unknown;
      try {
        const { data } = await client.request(
          "GET /repos/{owner}/{repo}/branches/{branch}/protection",
          {
            owner,
            repo,
            branch: pr.data.base.ref,
          },
        );
        protectionData = data;
      } catch (error) {
        requestFailure(error, "github_branch_unprotected");
      }
      const protection = branchProtection.safeParse(protectionData);
      const restrictions = protection.success
        ? protection.data.restrictions
        : null;
      const reviewsProtection = protection.success
        ? protection.data.required_pull_request_reviews
        : null;
      const bypass = reviewsProtection?.bypass_pull_request_allowances;
      const requiredContextNames = new Set([
        ...(protection.success
          ? (protection.data.required_status_checks?.contexts ?? [])
          : []),
        ...(protection.success
          ? (protection.data.required_status_checks?.checks.map(
              (check) => check.context,
            ) ?? [])
          : []),
      ]);
      const appIsOnlyPushActor =
        restrictions !== null &&
        restrictions.users.length === 0 &&
        restrictions.teams.length === 0 &&
        restrictions.apps.length === 1 &&
        restrictions.apps[0]?.slug.toLowerCase() ===
          policy.appSlug.toLowerCase();
      const hasNoReviewBypass =
        !bypass ||
        (bypass.users.length === 0 &&
          bypass.teams.length === 0 &&
          bypass.apps.length === 0);
      if (
        !protection.success ||
        protection.data.enforce_admins?.enabled !== true ||
        !reviewsProtection ||
        !appIsOnlyPushActor ||
        !hasNoReviewBypass ||
        policy.requiredChecks.some((name) => !requiredContextNames.has(name))
      ) {
        throw new HttpError(409, "github_branch_protection_incomplete");
      }

      let activeRules: unknown;
      try {
        const { data } = await client.request(
          "GET /repos/{owner}/{repo}/rules/branches/{branch}",
          {
            owner,
            repo,
            branch: pr.data.base.ref,
          },
        );
        activeRules = data;
      } catch (error) {
        requestFailure(error, "github_branch_rules_unavailable");
      }
      if (!Array.isArray(activeRules))
        throw new HttpError(502, "github_unavailable");
      if (activeRules.length > 0)
        throw new HttpError(409, "github_ruleset_conflict");

      const [rawReviews, rawRuns, rawStatuses] = await Promise.all([
        this.listPullRequestReviews(client, owner, repo, pullNumber),
        policy.requiredChecks.length
          ? this.listCheckRuns(client, owner, repo, pr.data.head.sha)
          : Promise.resolve([]),
        policy.requiredChecks.length
          ? this.listCommitStatuses(client, owner, repo, pr.data.head.sha)
          : Promise.resolve([]),
      ]);
      const latestReviewByUser = new Map<
        number,
        { state: string; submittedAt: number }
      >();
      for (const value of rawReviews) {
        const item = review.safeParse(value);
        if (
          !item.success ||
          !item.data.submitted_at ||
          item.data.user.id === pr.data.user.id
        )
          continue;
        const timestamp = Date.parse(item.data.submitted_at);
        const previous = latestReviewByUser.get(item.data.user.id);
        if (!previous || timestamp >= previous.submittedAt) {
          latestReviewByUser.set(item.data.user.id, {
            state: item.data.state,
            submittedAt: timestamp,
          });
        }
      }
      const approvalCount = [...latestReviewByUser.values()].filter(
        (item) => item.state === "APPROVED",
      ).length;
      const requiredApprovals = Math.max(
        policy.requiredApprovals,
        reviewsProtection.required_approving_review_count,
      );
      if (approvalCount < requiredApprovals)
        throw new HttpError(409, "required_approvals_missing");

      if (policy.requiredChecks.length) {
        const latestRunByName = new Map<
          string,
          { conclusion: string | null; id: number }
        >();
        for (const value of rawRuns) {
          const item = checkRun.safeParse(value);
          if (!item.success) continue;
          const previous = latestRunByName.get(item.data.name);
          if (!previous || item.data.id >= previous.id) {
            latestRunByName.set(item.data.name, {
              conclusion:
                item.data.status === "completed" ? item.data.conclusion : null,
              id: item.data.id,
            });
          }
        }
        const latestStatusByName = new Map<
          string,
          { state: string; updatedAt: number }
        >();
        for (const value of rawStatuses) {
          const item = commitStatus.safeParse(value);
          if (!item.success) continue;
          const updatedAt = Date.parse(item.data.updated_at);
          const previous = latestStatusByName.get(item.data.context);
          if (!previous || updatedAt >= previous.updatedAt) {
            latestStatusByName.set(item.data.context, {
              state: item.data.state,
              updatedAt,
            });
          }
        }
        const checksPass = policy.requiredChecks.every(
          (name) =>
            latestRunByName.get(name)?.conclusion === "success" ||
            latestStatusByName.get(name)?.state === "success",
        );
        if (!checksPass) throw new HttpError(409, "required_checks_missing");
      }

      if (pr.data.mergeable !== true || pr.data.mergeable_state !== "clean") {
        throw new HttpError(409, "pull_request_not_mergeable");
      }

      try {
        const { data } = await client.request(
          "PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge",
          {
            owner,
            repo,
            pull_number: pullNumber,
            sha: pr.data.head.sha,
          },
        );
        if (!data.merged) throw new HttpError(409, "pull_request_not_merged");
        return { merged: true, sha: data.sha, targetBranch: pr.data.base.ref };
      } catch (error) {
        requestFailure(
          error,
          "pull_request_not_found",
          "github_permissions_missing",
        );
      }
    },

    async listPullRequestReviews(
      client: InstanceType<typeof Octokit>,
      owner: string,
      repo: string,
      pullNumber: number,
    ) {
      const items: unknown[] = [];
      for (let page = 1; page <= 10; page++) {
        try {
          const { data } = await client.request(
            "GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews",
            {
              owner,
              repo,
              pull_number: pullNumber,
              per_page: 100,
              page,
            },
          );
          items.push(...data);
          if (data.length < 100) return items;
        } catch (error) {
          requestFailure(error, "pull_request_not_found");
        }
      }
      throw new HttpError(502, "github_response_too_large");
    },

    async listCheckRuns(
      client: InstanceType<typeof Octokit>,
      owner: string,
      repo: string,
      ref: string,
    ) {
      const items: unknown[] = [];
      for (let page = 1; page <= 10; page++) {
        try {
          const { data } = await client.request(
            "GET /repos/{owner}/{repo}/commits/{ref}/check-runs",
            {
              owner,
              repo,
              ref,
              per_page: 100,
              page,
            },
          );
          items.push(...data.check_runs);
          if (data.check_runs.length < 100) return items;
        } catch (error) {
          requestFailure(error, "pull_request_not_found");
        }
      }
      throw new HttpError(502, "github_response_too_large");
    },

    async listCommitStatuses(
      client: InstanceType<typeof Octokit>,
      owner: string,
      repo: string,
      ref: string,
    ) {
      try {
        const { data } = await client.request(
          "GET /repos/{owner}/{repo}/commits/{ref}/status",
          {
            owner,
            repo,
            ref,
          },
        );
        return data.statuses as unknown[];
      } catch (error) {
        requestFailure(error, "pull_request_not_found");
      }
    },
  };
}

export type GitHubAppService = ReturnType<typeof githubAppService>;
