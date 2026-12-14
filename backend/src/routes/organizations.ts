import { Router } from "express";
import type { Config } from "../config/env.js";
import { requireSession } from "../middleware/auth.js";
import { authorize, identifyUser, membership } from "../middleware/organization.js";
import type { CacheService } from "../services/cache.service.js";
import { organizationService } from "../services/organization.service.js";
import type { GitHubService } from "../services/github.js";
import type { SessionService } from "../services/sessions.js";
import { createOrganization, id, validate } from "../validators/organization.js";

export function organizationRoutes(
  _config: Config,
  sessions: SessionService,
  github: GitHubService,
  cache: CacheService,
) {
  const router = Router();
  const organizations = organizationService(cache);
  router.use(requireSession(sessions, github), identifyUser);
  router.get("/", async (_req, res) => {
    res.json(await organizations.list(res.locals.userId));
  });
  router.post("/", async (req, res) => {
    const data = validate(createOrganization, req.body);
    res.status(201).json({ organization: await organizations.create(res.locals.userId, data) });
  });
  router.get("/:organizationId/members", membership("view"), async (req, res) => {
    res.json({ members: await organizations.members(res.locals.access.organizationId) });
  });
  router.get("/:organizationId", async (req, res) => {
    const organizationId = validate(id, req.params.organizationId);
    const access = await authorize(organizationId, res.locals.userId, "view");
    res.json({ organization: await organizations.details(access) });
  });
  return router;
}
