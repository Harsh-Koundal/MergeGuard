import { Router } from "express";
import type { Config } from "../config/env.js";
import { requireMergeIdentity } from "../middleware/extension.js";
import { GitHubInstallation } from "../models/github-installation.js";
import { MergeAudit } from "../models/merge-audit.js";
import { Repository } from "../models/repository.js";
import type { GitHubAppService } from "../services/github-app.js";
import type { GitHubService } from "../services/github.js";
import type { SessionService } from "../services/sessions.js";
import {
  canMerge,
  repositoryPermission,
} from "../services/repository-permissions.js";
import { HttpError } from "../utils/errors.js";
import { id, validate } from "../validators/organization.js";

const pullNumber = (value: unknown) => {
  if (typeof value !== "string" || !/^[1-9]\d{0,8}$/.test(value)) {
    throw new HttpError(400, "invalid_pull_request_number");
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number))
    throw new HttpError(400, "invalid_pull_request_number");
  return number;
};

export function mergeRoutes(
  config: Config,
  sessions: SessionService,
  github: GitHubService,
  app: GitHubAppService,
) {
  const router = Router();

  router.post(
    "/:repositoryId/pull-requests/:number/merge",
    requireMergeIdentity(config, sessions, github),
    async (req, res) => {
      const repositoryId = validate(id, req.params.repositoryId);
      const number = pullNumber(req.params.number);
      const audit = await MergeAudit.create({
        action: "MERGE_REQUEST",
        requestingUserId: res.locals.userId,
        repositoryId,
        organizationId: null,
        pullRequestNumber: number,
        authorization: "PENDING",
        denialReason: null,
        mergeResult: "PENDING",
        failureReason: null,
      });
      console.info(
        JSON.stringify({
          type: "merge_audit",
          action: "merge_request_initiated",
          auditId: audit._id.toString(),
          requestingUserId: res.locals.userId,
          repositoryId,
          pullRequestNumber: number,
        }),
      );

      let authorized = false;
      let denialRecorded = false;
      const deny = async (status: number, code: string): Promise<never> => {
        denialRecorded = true;
        await MergeAudit.updateOne(
          { _id: audit._id },
          {
            $set: {
              authorization: "DENIED",
              denialReason: code,
              mergeResult: "NOT_ATTEMPTED",
              failureReason: null,
            },
          },
        );
        console.info(
          JSON.stringify({
            type: "merge_audit",
            action: "merge_authorization_denied",
            auditId: audit._id.toString(),
            requestingUserId: res.locals.userId,
            repositoryId,
            pullRequestNumber: number,
            reason: code,
          }),
        );
        throw new HttpError(status, code);
      };

      try {
        const repository = await Repository.findById(repositoryId);
        if (!repository || repository.connectionStatus === "disconnected") {
          return await deny(404, "repository_not_found");
        }
        await MergeAudit.updateOne(
          { _id: audit._id },
          { $set: { organizationId: repository.organizationId } },
        );

        const permission = await repositoryPermission(
          repository,
          res.locals.userId,
        );
        if (!permission)
          return await deny(403, "organization_membership_required");
        if (!canMerge(permission))
          return await deny(403, "merge_permission_required");
        authorized = true;
        await MergeAudit.updateOne(
          { _id: audit._id },
          { $set: { authorization: "AUTHORIZED" } },
        );

        if (repository.connectionStatus !== "connected") {
          throw new HttpError(409, "repository_not_connected");
        }
        if (!repository.settings.mergeGuardEnabled) {
          throw new HttpError(409, "mergeguard_not_enabled");
        }
        const installation = await GitHubInstallation.findOne({
          organizationId: repository.organizationId,
          installationId: repository.installationId,
          status: "active",
        }).lean();
        if (!installation)
          throw new HttpError(409, "installation_not_connected");

        const ownerAndName = repository.fullName.split("/");
        if (ownerAndName.length !== 2 || ownerAndName.some((part) => !part)) {
          throw new HttpError(409, "invalid_repository_identity");
        }
        const result = await app.mergePullRequest(
          repository.installationId,
          ownerAndName[0]!,
          ownerAndName[1]!,
          number,
          repository.githubRepositoryId,
          {
            appSlug: config.GITHUB_APP_SLUG,
            protectedBranches: repository.settings.protectedBranches,
            requiredApprovals: repository.settings.requiredApprovals,
            requiredChecks: repository.settings.requiredChecks,
          },
        );
        await MergeAudit.updateOne(
          { _id: audit._id },
          {
            $set: {
              mergeResult: "MERGED",
              mergedSha: result.sha,
              failureReason: null,
            },
          },
        );
        console.info(
          JSON.stringify({
            type: "merge_audit",
            action: "merge_completed",
            auditId: audit._id.toString(),
            requestingUserId: res.locals.userId,
            repositoryId,
            pullRequestNumber: number,
            authorization: "AUTHORIZED",
            result: "MERGED",
          }),
        );
        res.json({ merge: { ...result, auditId: audit._id.toString() } });
      } catch (error) {
        if (denialRecorded) throw error;
        if (!authorized && !denialRecorded) {
          const status = error instanceof HttpError ? error.status : 500;
          const code =
            error instanceof HttpError ? error.code : "internal_error";
          if (status < 500) return await deny(status, code);
        }
        const failureReason =
          error instanceof HttpError ? error.code : "github_unavailable";
        await MergeAudit.updateOne(
          { _id: audit._id },
          {
            $set: {
              ...(authorized && { authorization: "AUTHORIZED" }),
              mergeResult: "FAILED",
              failureReason,
            },
          },
        );
        console.info(
          JSON.stringify({
            type: "merge_audit",
            action: "merge_failed",
            auditId: audit._id.toString(),
            requestingUserId: res.locals.userId,
            repositoryId,
            pullRequestNumber: number,
            authorization: authorized ? "AUTHORIZED" : "PENDING",
            reason: failureReason,
          }),
        );
        if (error instanceof HttpError) throw error;
        throw new HttpError(500, "internal_error");
      }
    },
  );
  return router;
}
