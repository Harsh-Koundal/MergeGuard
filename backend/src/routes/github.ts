import { Router } from "express";
import type { Config } from "../config/env.js";
import { requireSession } from "../middleware/auth.js";
import { authorize, identifyUser, membership } from "../middleware/organization.js";
import { GitHubInstallation } from "../models/github-installation.js";
import { Organization } from "../models/organization.js";
import { InstallationAttempt } from "../models/session.js";
import { githubAppService, type GitHubAppService } from "../services/github-app.js";
import type { GitHubService } from "../services/github.js";
import type { SessionService } from "../services/sessions.js";
import { repositoryService } from "../services/repository.service.js";
import { HttpError } from "../utils/errors.js";
import { id, validate } from "../validators/organization.js";
import {
  installationCallback,
  installationId as installationIdSchema,
  parse,
  repositoryConnection,
  repositorySettings,
} from "../validators/repositories.js";
import { digest, randomId } from "../utils/crypto.js";

const ATTEMPT_TTL_MS = 10 * 60_000;

export function githubRoutes(
  config: Config,
  sessions: SessionService,
  github: GitHubService,
  app: GitHubAppService = githubAppService(config),
) {
  const router = Router();
  const repositories = repositoryService(app);
  router.use(requireSession(sessions, github), identifyUser);

  router.get("/installations", async (req, res) => {
    const organizationId = validate(id, req.query.organizationId);
    const access = await authorize(organizationId, res.locals.userId, "manageMembers");
    const session = await sessions.read(req);
    if (!session) throw new HttpError(401, "unauthorized");
    const items = await app.listUserInstallations(session.token);
    const linked = await GitHubInstallation.find({
      organizationId: access.organizationId,
    }).lean();
    const links = new Map(linked.map((item) => [item.installationId, item]));
    res.json({
      installations: items.map((item) => {
        const connection = links.get(item.id);
        return {
          installationId: item.id,
          accountId: item.account.id,
          accountLogin: item.account.login,
          accountType: item.account.type,
          repositorySelection: item.repository_selection,
          status: connection?.status ?? "available",
        };
      }),
    });
  });

  router.get("/installations/start", async (req, res) => {
    const organizationId = validate(id, req.query.organizationId);
    const access = await authorize(organizationId, res.locals.userId, "manageMembers");
    const state = randomId();
    await InstallationAttempt.create({
      _id: digest(config.SESSION_SECRET, "installation:" + state),
      organizationId: access.organizationId,
      userId: res.locals.userId,
      expiresAt: new Date(Date.now() + ATTEMPT_TTL_MS),
    });
    res.redirect(302, app.installationUrl(state));
  });

  router.get("/installations/callback", async (req, res) => {
    const { state, installation_id, setup_action } = parse(installationCallback, req.query);
    const attempt = await InstallationAttempt.findOneAndDelete({
      _id: digest(config.SESSION_SECRET, "installation:" + state),
      expiresAt: { $gt: new Date() },
    });
    if (!attempt || attempt.userId.toString() !== res.locals.userId) {
      throw new HttpError(400, "invalid_state");
    }
    const access = await authorize(attempt.organizationId.toString(), res.locals.userId, "manageMembers");
    const session = await sessions.read(req);
    if (!session) throw new HttpError(401, "unauthorized");
    const installation = await app.validateInstallation(session.token, installation_id);
    const organization = await Organization.findById(access.organizationId);
    if (!organization) throw new HttpError(404, "organization_not_found");
    if (
      organization.githubOrganization &&
      (installation.account.type !== "Organization" ||
        organization.githubOrganization.toLowerCase() !== installation.account.login.toLowerCase())
    ) {
      throw new HttpError(403, "installation_account_mismatch");
    }
    await GitHubInstallation.findOneAndUpdate(
      { installationId: installation.id, organizationId: access.organizationId },
      {
        $set: {
          accountId: installation.account.id,
          accountLogin: installation.account.login,
          accountType: installation.account.type,
          status: "active",
          connectedBy: res.locals.userId,
          repositorySelection: installation.repository_selection,
        },
      },
      { upsert: true, runValidators: true, setDefaultsOnInsert: true, returnDocument: "after" },
    );
    res.redirect(
      303,
      `${config.FRONTEND_URL}/organizations/${access.organizationId}/repositories?installation=${installation_id}&setup=${setup_action}`,
    );
  });

  router.get(
    "/installations/:installationId/repositories",
    async (req, res, next) => {
      const organizationId = validate(id, req.query.organizationId);
      res.locals.access = await authorize(organizationId, res.locals.userId, "manageMembers");
      next();
    },
    async (req, res) => {
      const installationId = parse(installationIdSchema, req.params.installationId);
      const session = await sessions.read(req);
      if (!session) throw new HttpError(401, "unauthorized");
      res.json({
        repositories: await repositories.available(res.locals.access, session.token, installationId),
      });
    },
  );

  router.get("/organizations/:organizationId/repositories", membership("view"), async (req, res) => {
    res.json({ repositories: await repositories.list(res.locals.access.organizationId) });
  });

  router.post("/organizations/:organizationId/repositories", membership("manageMembers"), async (req, res) => {
    const body = parse(repositoryConnection, req.body);
    const session = await sessions.read(req);
    if (!session) throw new HttpError(401, "unauthorized");
    res.status(201).json({
      repository: await repositories.connect(
        res.locals.access,
        session.token,
        body.installationId,
        body.githubRepositoryId,
      ),
    });
  });

  router.get("/repositories/:repositoryId", async (req, res) => {
    const repositoryId = validate(id, req.params.repositoryId);
    const repository = await repositories.details(repositoryId);
    await authorize(repository.organizationId, res.locals.userId, "view");
    res.json({ repository });
  });

  router.delete("/repositories/:repositoryId", async (req, res) => {
    const repositoryId = validate(id, req.params.repositoryId);
    const repository = await repositories.details(repositoryId);
    await authorize(repository.organizationId, res.locals.userId, "manageMembers");
    await repositories.disconnect(repositoryId);
    res.sendStatus(204);
  });

  router.patch("/repositories/:repositoryId/settings", async (req, res) => {
    const repositoryId = validate(id, req.params.repositoryId);
    const repository = await repositories.details(repositoryId);
    const access = await authorize(repository.organizationId, res.locals.userId, "manageMembers");
    res.json({
      repository: await repositories.updateSettings(
        access,
        repositoryId,
        parse(repositorySettings, req.body),
      ),
    });
  });

  router.post("/repositories/:repositoryId/sync", async (req, res) => {
    const repositoryId = validate(id, req.params.repositoryId);
    const repository = await repositories.details(repositoryId);
    const access = await authorize(repository.organizationId, res.locals.userId, "manageMembers");
    const session = await sessions.read(req);
    if (!session) throw new HttpError(401, "unauthorized");
    res.json({ repository: await repositories.sync(access, session.token, repositoryId) });
  });

  return router;
}

