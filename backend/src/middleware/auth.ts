import type { RequestHandler } from "express";
import type { GitHubService } from "../services/github.js";
import type { SessionService } from "../services/sessions.js";
import { HttpError } from "../utils/errors.js";

export function requireSession(sessions: SessionService, github: GitHubService): RequestHandler {
  return async (req, res, next) => {
    if (!sessions.hasCookie(req)) throw new HttpError(401, "unauthorized");
    const session = await sessions.read(req);
    if (session) {
      try {
        const profile = await github.profile(session.token, session.key);
        if (profile.githubId === session.githubId && session.expiresAt.getTime() > Date.now()) {
          res.locals.user = profile;
          res.locals.githubToken = session.token;
          res.locals.expiresAt = session.expiresAt;
          return next();
        }
      } catch (error) {
        // Network failures and rate limits must not sign the user out.
        if (!(error instanceof HttpError && error.status === 401)) throw error;
      }
    }
    await sessions.destroy(req, res);
    throw new HttpError(401, "authorization_expired");
  };
}

// Browsers cannot submit this header cross-origin without a CORS preflight.
export function csrfProtection(frontend: string): RequestHandler {
  return (req, _res, next) => {
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      (req.get("Origin") !== frontend || req.get("X-MergeGuard-CSRF") !== "1")
    ) {
      throw new HttpError(403, "csrf_rejected");
    }
    next();
  };
}
