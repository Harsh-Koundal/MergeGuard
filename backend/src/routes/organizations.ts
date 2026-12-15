import { Router } from "express";
import type { Config } from "../config/env.js";
import { requireSession } from "../middleware/auth.js";
import {
  authorize,
  identifyUser,
  membership,
} from "../middleware/organization.js";
import type { CacheService } from "../services/cache.service.js";
import { organizationService } from "../services/organization.service.js";
import { invitationService } from "../services/invitation.service.js";
import { MergeAudit } from "../models/merge-audit.js";
import { PullRequest } from "../models/pull-request.js";
import { Repository } from "../models/repository.js";
import type { GitHubService } from "../services/github.js";
import type { SessionService } from "../services/sessions.js";
import {
  createOrganization,
  id,
  validate,
  changeRole,
  invite,
  respond,
  listLimit,
} from "../validators/organization.js";

export function organizationRoutes(
  config: Config,
  sessions: SessionService,
  github: GitHubService,
  cache: CacheService,
) {
  const router = Router();
  const organizations = organizationService(cache);
  const invitations = invitationService(config, cache);
  router.use(requireSession(sessions, github), identifyUser);
  router.get("/", async (_req, res) => {
    res.json(await organizations.list(res.locals.userId));
  });
  router.post("/", async (req, res) => {
    const data = validate(createOrganization, req.body);
    res.status(201).json({
      organization: await organizations.create(res.locals.userId, data),
    });
  });
  router.get("/invitations/inbox", async (_req, res) => {
    res.json({ invitations: await invitations.inbox(res.locals.userId) });
  });
  router.post("/invitations/respond", async (req, res) => {
    const body = validate(respond, req.body);
    const organizationId = await invitations.respond(
      res.locals.userId,
      body.token,
      true,
    );
    res.json({ organizationId });
  });
  router.post("/invitations/decline", async (req, res) => {
    const body = validate(respond, req.body);
    const organizationId = await invitations.respond(
      res.locals.userId,
      body.token,
      false,
    );
    res.json({ organizationId });
  });
  router.get(
    "/:organizationId/members",
    membership("view"),
    async (req, res) => {
      res.json({
        members: await organizations.members(res.locals.access.organizationId),
        currentUserId: res.locals.userId,
      });
    },
  );
  router.patch(
    "/:organizationId/members/:memberId",
    membership("manageMembers"),
    async (req, res) => {
      const memberId = validate(id, req.params.memberId);
      const body = validate(changeRole, req.body);
      await organizations.changeMember(res.locals.access, memberId, body.role);
      res.sendStatus(204);
    },
  );
  router.delete(
    "/:organizationId/members/:memberId",
    membership("manageMembers"),
    async (req, res) => {
      const memberId = validate(id, req.params.memberId);
      await organizations.changeMember(res.locals.access, memberId);
      res.sendStatus(204);
    },
  );
  router.get(
    "/:organizationId/invitations",
    membership("manageMembers"),
    async (req, res) => {
      res.json({
        invitations: await invitations.sent(res.locals.access.organizationId),
      });
    },
  );
  router.post(
    "/:organizationId/invitations",
    membership("invite"),
    async (req, res) => {
      const body = validate(invite, req.body);
      res.status(201).json({
        invitation: await invitations.create(res.locals.access, body.username),
      });
    },
  );
  router.delete(
    "/:organizationId/invitations/:invitationId",
    membership("invite"),
    async (req, res) => {
      const invitationId = validate(id, req.params.invitationId);
      await invitations.revoke(res.locals.access, invitationId);
      res.sendStatus(204);
    },
  );
  router.get("/:organizationId/overview", async (req, res) => {
    const organizationId = validate(id, req.params.organizationId);
    const access = await authorize(organizationId, res.locals.userId, "view");
    res.json(await organizations.overview(access));
  });
  router.get(
    "/:organizationId/pull-requests",
    membership("view"),
    async (req, res) => {
      const limit = validate(listLimit, req.query.limit);
      const rows = await PullRequest.find({
        organizationId: res.locals.access.organizationId,
      })
        .sort({ githubUpdatedAt: -1, updatedAt: -1 })
        .limit(limit)
        .populate<{
          repositoryId: { _id: unknown; fullName: string; htmlUrl: string };
        }>("repositoryId", "fullName htmlUrl")
        .lean();
      res.json({
        pullRequests: rows
          .filter((row) => row.repositoryId)
          .map((row) => ({
            number: row.number,
            authorGithubId: row.authorGithubId,
            authorLogin: row.authorLogin,
            sourceBranch: row.sourceBranch,
            targetBranch: row.targetBranch,
            state: row.state,
            merged: row.merged,
            draft: row.draft,
            headSha: row.headSha,
            htmlUrl: row.htmlUrl,
            githubUpdatedAt: row.githubUpdatedAt,
            repository: row.repositoryId,
          })),
      });
    },
  );
  router.get(
    "/:organizationId/audit-logs",
    membership("view"),
    async (req, res) => {
      const limit = validate(listLimit, req.query.limit);
      const rows = await MergeAudit.find({
        organizationId: res.locals.access.organizationId,
      })
        .sort({ createdAt: -1 })
        .limit(limit)
        .populate<{
          requestingUserId: {
            _id: unknown;
            username: string;
            githubId: string;
          };
        }>("requestingUserId", "username githubId")
        .lean();
      const repositoryIds = [...new Set(rows.map((row) => row.repositoryId))];
      const repositories = await Repository.find({
        _id: { $in: repositoryIds },
      })
        .select("_id fullName")
        .lean();
      const names = new Map(
        repositories.map((repository) => [
          repository._id.toString(),
          repository.fullName,
        ]),
      );
      res.json({
        auditLogs: rows.map((row) => ({
          id: String(row._id),
          action: row.action,
          requestingUser: row.requestingUserId
            ? {
                userId: String(row.requestingUserId._id),
                username: row.requestingUserId.username,
                githubId: row.requestingUserId.githubId,
              }
            : null,
          repositoryId: row.repositoryId,
          repositoryName:
            names.get(row.repositoryId) ?? "Disconnected repository",
          pullRequestNumber: row.pullRequestNumber,
          authorization: row.authorization,
          denialReason: row.denialReason,
          mergeResult: row.mergeResult,
          failureReason: row.failureReason,
          mergedSha: row.mergedSha,
          createdAt: row.createdAt,
        })),
      });
    },
  );
  router.get("/:organizationId", async (req, res) => {
    const organizationId = validate(id, req.params.organizationId);
    const access = await authorize(organizationId, res.locals.userId, "view");
    res.json({ organization: await organizations.details(access) });
  });
  return router;
}
