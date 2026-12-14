import type { Config } from "../config/env.js";
import { HttpError } from "../utils/errors.js";
import { githubUser, tokenResponse } from "../validators/github.js";
import type { CacheService } from "./cache.service.js";

export function githubService(config: Config, cache: CacheService, request = fetch) {
  async function github(url: string, options: RequestInit) {
    try {
      const response = await request(url, {
        ...options,
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 401) throw new HttpError(401, "authorization_expired");
      if (response.status === 304) return { status: 304, data: undefined, etag: null };
      if (!response.ok) throw new HttpError(502, "github_unavailable");
      return {
        status: response.status,
        data: (await response.json()) as unknown,
        etag: response.headers.get("etag"),
      };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, "github_unavailable");
    }
  }

  return {
    authorizationUrl(state: string, challenge: string) {
      const params = new URLSearchParams({
        client_id: config.GITHUB_CLIENT_ID,
        redirect_uri: config.GITHUB_CALLBACK_URL,
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
      });
      return "https://github.com/login/oauth/authorize?" + params;
    },

    async exchange(code: string, verifier: string) {
      const { data } = await github("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({
          client_id: config.GITHUB_CLIENT_ID,
          client_secret: config.GITHUB_CLIENT_SECRET,
          redirect_uri: config.GITHUB_CALLBACK_URL,
          code,
          code_verifier: verifier,
        }),
      });
      // GitHub can return a 200 error object for invalid or used codes.
      if (data && typeof data === "object" && "error" in data) {
        throw new HttpError(400, "authorization_failed");
      }
      const token = tokenResponse.safeParse(data);
      if (!token.success) throw new HttpError(502, "github_unavailable");
      return token.data;
    },

    async profile(token: string, sessionKey?: string) {
      // A cache hit never authorizes a session. GitHub must still accept this token.
      const cached = sessionKey ? await cache.getProfile(sessionKey) : undefined;
      const { status, data, etag } = await github("https://api.github.com/user", {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: "Bearer " + token,
          ...(cached && { "If-None-Match": cached.etag }),
          "User-Agent": "MergeGuard",
          "X-GitHub-Api-Version": "2026-03-10",
        },
      });
      if (status === 304 && cached) return cached.profile;
      const profile = githubUser.safeParse(data);
      if (!profile.success) throw new HttpError(502, "github_unavailable");
      if (sessionKey && etag) await cache.putProfile(sessionKey, { etag, profile: profile.data });
      else if (sessionKey && cached) await cache.invalidateProfile(sessionKey);
      return profile.data;
    },
  };
}

export type GitHubService = ReturnType<typeof githubService>;
