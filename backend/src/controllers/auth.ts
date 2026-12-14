import type { Request, Response } from "express";
import type { GitHubService } from "../services/github.js";
import type { SessionService } from "../services/sessions.js";
import { User } from "../models/user.js";
import { callbackQuery } from "../validators/github.js";
import { HttpError } from "../utils/errors.js";

export function authController(frontend: string, sessions: SessionService, github: GitHubService) {
  return {
    async login(_req: Request, res: Response) {
      const { state, codeChallenge } = await sessions.begin(res);
      res.redirect(github.authorizationUrl(state, codeChallenge));
    },

    async callback(req: Request, res: Response) {
      const query = callbackQuery.safeParse(req.query);
      if (!query.success) throw new HttpError(400, "invalid_callback");
      const { state } = query.data;
      const verifier = await sessions.consume(req, res, state);
      if (!verifier) throw new HttpError(400, "invalid_state");
      if ("error" in query.data) {
        throw new HttpError(
          400,
          query.data.error === "access_denied" ? "access_denied" : "authorization_failed",
        );
      }

      const startedAt = Date.now();
      const { access_token, expires_in } = await github.exchange(query.data.code, verifier);
      const expiresAt = expires_in ? startedAt + expires_in * 1000 : Infinity;
      const profile = await github.profile(access_token);
      if (expiresAt <= Date.now()) throw new HttpError(401, "authorization_expired");
      const { githubId, ...details } = profile;
      await User.updateOne({ githubId }, { $set: details }, { upsert: true, runValidators: true });
      await sessions.create(req, res, githubId, access_token, expiresAt);
      res.redirect(303, frontend + "/dashboard");
    },

    me(_req: Request, res: Response) {
      res.json({ user: res.locals.user, expiresAt: res.locals.expiresAt });
    },

    async logout(req: Request, res: Response) {
      await sessions.logout(req, res);
      res.sendStatus(204);
    },
  };
}
