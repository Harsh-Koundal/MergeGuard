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
  html_url: z.url({ protocol: /^https$/ }).refine((value) => new URL(value).origin === "https://github.com"),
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
    if (error.status === 401 || error.status === 403) throw new HttpError(403, "installation_access_denied");
  }
  throw new HttpError(502, "github_unavailable");
}

export function githubAppService(config: Config, request: typeof fetch = fetch) {
  const app = new Octokit({
    authStrategy: createAppAuth,
    auth: { appId: config.GITHUB_APP_ID, privateKey: config.GITHUB_APP_PRIVATE_KEY },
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

  async function appInstallation(installationId: number) {
    try {
      const { data } = await app.request("GET /app/installations/{installation_id}", {
        installation_id: installationId,
      });
      const parsed = installation.safeParse(data);
      if (!parsed.success || String(parsed.data.app_id) !== config.GITHUB_APP_ID) {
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
          if (page === 10) throw new HttpError(502, "github_response_too_large");
        }
        return items.flatMap((item) => {
          const parsed = installation.safeParse(item);
          return parsed?.success && String(parsed.data.app_id) === config.GITHUB_APP_ID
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
        if (!authorized.success || String(authorized.data.app_id) !== config.GITHUB_APP_ID) {
          throw new HttpError(403, "installation_access_denied");
        }
        const installed = await appInstallation(installationId);
        if (
          authorized.data.account.id !== installed.account.id ||
          authorized.data.account.login.toLowerCase() !== installed.account.login.toLowerCase()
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
        const { token } = await appAuth({ type: "installation", installationId });
        const client = new Octokit({ auth: token, request: { fetch: request } });
        const items: unknown[] = [];
        for (let page = 1; page <= 100; page++) {
          const { data } = await client.request("GET /installation/repositories", {
            per_page: 100,
            page,
          });
          items.push(...data.repositories);
          if (data.repositories.length < 100) break;
          if (page === 100) throw new HttpError(502, "github_response_too_large");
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
  };
}

export type GitHubAppService = ReturnType<typeof githubAppService>;
