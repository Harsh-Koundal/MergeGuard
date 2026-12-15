import { Router } from "express";
import { z } from "zod";
import type { Config } from "../config/env.js";
import { requireSession } from "../middleware/auth.js";
import { requireExtensionSession } from "../middleware/extension.js";
import { identifyUser } from "../middleware/organization.js";
import type { GitHubAppService } from "../services/github-app.js";
import type { GitHubService } from "../services/github.js";
import type { SessionService } from "../services/sessions.js";
import { extensionService } from "../services/extension.service.js";
import { HttpError } from "../utils/errors.js";
import { validate } from "../validators/organization.js";

const grantBody = z.strictObject({
  code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
const contextQuery = z.strictObject({
  owner: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/),
  repo: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/),
  number: z.coerce.number().int().min(1).max(999_999_999),
});

export function extensionRoutes(
  config: Config,
  sessions: SessionService,
  github: GitHubService,
  githubApp: GitHubAppService,
) {
  const router = Router();
  const extension = extensionService(config, githubApp);

  router.post(
    "/grants",
    requireSession(sessions, github),
    identifyUser,
    async (_req, res) => {
      if (!config.CHROME_EXTENSION_ID)
        throw new HttpError(409, "extension_not_configured");
      res.status(201).json({
        grant: await extension.grant(
          res.locals.userId,
          res.locals.expiresAt,
          res.locals.sessionKey,
        ),
      });
    },
  );

  router.post("/session", async (req, res) => {
    const expectedOrigin = config.CHROME_EXTENSION_ID
      ? `chrome-extension://${config.CHROME_EXTENSION_ID}`
      : undefined;
    if (!expectedOrigin || req.get("Origin") !== expectedOrigin) {
      throw new HttpError(403, "extension_origin_rejected");
    }
    const body = validate(grantBody, req.body);
    res.json(await extension.exchange(body.code));
  });

  router.use(requireExtensionSession(config));
  router.get("/me", async (_req, res) => {
    res.json(
      await extension.me(
        res.locals.userId,
        res.locals.extensionSessionExpiresAt!,
      ),
    );
  });
  router.get("/pull-request", async (req, res) => {
    const query = validate(contextQuery, req.query);
    res.json({
      context: await extension.pullRequestContext(
        res.locals.userId,
        query.owner,
        query.repo,
        query.number,
      ),
    });
  });
  router.post("/logout", async (_req, res) => {
    await extension.revoke(res.locals.extensionSessionId!);
    res.sendStatus(204);
  });
  return router;
}
