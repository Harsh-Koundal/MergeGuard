import type { Config } from "../config/env.js";
import type { GitHubAppService } from "./github-app.js";
import {
  ExtensionGrant,
  ExtensionSession,
} from "../models/extension-session.js";
import { User } from "../models/user.js";
import { GitHubInstallation } from "../models/github-installation.js";
import { PullRequest } from "../models/pull-request.js";
import { Repository } from "../models/repository.js";
import { HttpError } from "../utils/errors.js";
import { canMerge, repositoryPermission } from "./repository-permissions.js";
import { digest, randomId } from "../utils/crypto.js";

const GRANT_TTL_MS = 2 * 60_000;
const SESSION_TTL_MS = 8 * 60 * 60_000;

function extensionId(config: Config, value: string) {
  return digest(config.SESSION_SECRET, "extension-grant:" + value);
}

function sessionId(config: Config, value: string) {
  return digest(config.SESSION_SECRET, "extension-session:" + value);
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function extensionService(config: Config, githubApp: GitHubAppService) {
  return {
    async grant(userId: string, authExpiresAt: Date, parentSessionId: string) {
      const code = randomId();
      const now = Date.now();
      const expiresAt = new Date(
        Math.min(now + GRANT_TTL_MS, authExpiresAt.getTime()),
      );
      if (expiresAt.getTime() <= now)
        throw new HttpError(401, "authorization_expired");
      await ExtensionGrant.deleteMany({ userId });
      await ExtensionGrant.create({
        _id: extensionId(config, code),
        userId,
        parentSessionId,
        sessionExpiresAt: authExpiresAt,
        expiresAt,
      });
      return { code, expiresAt };
    },

    async exchange(code: string) {
      const grant = await ExtensionGrant.findOneAndDelete({
        _id: extensionId(config, code),
        expiresAt: { $gt: new Date() },
        sessionExpiresAt: { $gt: new Date() },
      }).lean();
      if (!grant) throw new HttpError(401, "extension_grant_expired");
      const user = await User.findById(grant.userId)
        .select("username githubId avatarUrl profileUrl")
        .lean();
      if (!user) throw new HttpError(401, "unauthorized");
      const token = randomId();
      const expiresAt = new Date(
        Math.min(Date.now() + SESSION_TTL_MS, grant.sessionExpiresAt.getTime()),
      );
      const id = sessionId(config, token);
      await ExtensionSession.create({
        _id: id,
        userId: grant.userId,
        parentSessionId: grant.parentSessionId,
        expiresAt,
      });
      return {
        accessToken: token,
        expiresAt,
        user: {
          githubId: user.githubId,
          username: user.username,
          avatarUrl: user.avatarUrl,
          profileUrl: user.profileUrl,
        },
      };
    },

    async me(userId: string, expiresAt: Date) {
      const user = await User.findById(userId)
        .select("username githubId avatarUrl profileUrl")
        .lean();
      if (!user) throw new HttpError(401, "unauthorized");
      return {
        user: {
          githubId: user.githubId,
          username: user.username,
          avatarUrl: user.avatarUrl,
          profileUrl: user.profileUrl,
        },
        expiresAt,
      };
    },

    async revoke(sessionDigest: string) {
      await ExtensionSession.deleteOne({ _id: sessionDigest });
    },

    async pullRequestContext(
      userId: string,
      owner: string,
      repoName: string,
      number: number,
    ) {
      const fullName = `${owner}/${repoName}`;
      const repositories = await Repository.find({
        fullName: new RegExp(`^${escapeRegex(fullName)}$`, "i"),
        connectionStatus: { $ne: "disconnected" },
      }).sort({ updatedAt: -1 });
      if (!repositories.length) {
        return {
          connected: false as const,
          managed: false,
          permission: null,
          canMerge: false,
        };
      }
      let repository = repositories[0]!;
      let permission = await repositoryPermission(repository, userId);
      if (!permission) {
        for (const candidate of repositories.slice(1)) {
          const candidatePermission = await repositoryPermission(
            candidate,
            userId,
          );
          if (candidatePermission) {
            repository = candidate;
            permission = candidatePermission;
            break;
          }
        }
      }
      const installation = await GitHubInstallation.findOne({
        organizationId: repository.organizationId,
        installationId: repository.installationId,
        status: "active",
      }).lean();
      const connected =
        repository.connectionStatus === "connected" && Boolean(installation);
      let pullRequest: Awaited<
        ReturnType<GitHubAppService["pullRequestContext"]>
      > | null = null;
      if (connected) {
        pullRequest = await githubApp.pullRequestContext(
          repository.installationId,
          repository.ownerLogin,
          repository.name,
          number,
          repository.githubRepositoryId,
        );
      } else {
        const stored = await PullRequest.findOne({
          repositoryId: repository._id,
          number,
        }).lean();
        if (stored) {
          pullRequest = {
            number,
            state: stored.state,
            merged: stored.merged,
            draft: stored.draft,
            targetBranch: stored.targetBranch,
          };
        }
      }

      const managed = connected && repository.settings.mergeGuardEnabled;
      const protectedTarget = Boolean(
        managed &&
        pullRequest &&
        repository.settings.protectedBranches.includes(
          pullRequest.targetBranch,
        ),
      );
      return {
        connected,
        managed,
        ...(permission && {
          repository: {
            id: repository._id.toString(),
            fullName: repository.fullName,
            connectionStatus: repository.connectionStatus,
          },
        }),
        permission,
        canMerge:
          canMerge(permission) &&
          protectedTarget &&
          pullRequest?.state === "open" &&
          !pullRequest.merged,
        pullRequest,
        protectedTarget,
        policy: permission
          ? {
              protectedBranches: repository.settings.protectedBranches,
              requiredApprovals: repository.settings.requiredApprovals,
              requiredChecks: repository.settings.requiredChecks,
            }
          : null,
      };
    },

    sessionDigest(token: string) {
      return sessionId(config, token);
    },
  };
}

export type ExtensionService = ReturnType<typeof extensionService>;
