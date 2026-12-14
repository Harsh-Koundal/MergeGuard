import mongoose from "mongoose";
import type { Access } from "../middleware/organization.js";
import { GitHubInstallation } from "../models/github-installation.js";
import { OrganizationMember } from "../models/organization-member.js";
import { Organization } from "../models/organization.js";
import { Repository } from "../models/repository.js";
import { HttpError } from "../utils/errors.js";
import type { GitHubRepository } from "./github-app.js";
import type { GitHubAppService } from "./github-app.js";

function isDuplicate(error: unknown) {
  return error instanceof mongoose.mongo.MongoServerError && error.code === 11000;
}

function serialize(row: InstanceType<typeof Repository>) {
  const settings = row.toObject().settings;
  return {
    id: row._id.toString(),
    githubRepositoryId: row.githubRepositoryId,
    name: row.name,
    fullName: row.fullName,
    ownerLogin: row.ownerLogin,
    description: row.description,
    isPrivate: row.isPrivate,
    defaultBranch: row.defaultBranch,
    htmlUrl: row.htmlUrl,
    installationId: row.installationId,
    organizationId: row.organizationId.toString(),
    connectionStatus: row.connectionStatus,
    settings: {
      ...settings,
      mergeUsers: settings.mergeUsers.map(String),
      reviewUsers: settings.reviewUsers.map(String),
      administrators: settings.administrators.map(String),
    },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function updateMetadata(row: InstanceType<typeof Repository>, repository: GitHubRepository) {
  row.set({
    name: repository.name,
    fullName: repository.fullName,
    ownerLogin: repository.ownerLogin,
    description: repository.description,
    isPrivate: repository.isPrivate,
    defaultBranch: repository.defaultBranch,
    htmlUrl: repository.htmlUrl,
    connectionStatus: "connected",
    disconnectedAt: null,
  });
}

export function repositoryService(github: GitHubAppService) {
  async function connectedInstallation(organizationId: string, installationId: number) {
    const installation = await GitHubInstallation.findOne({
      organizationId,
      installationId,
      status: "active",
    });
    if (!installation) throw new HttpError(404, "installation_not_connected");
    const organization = await Organization.findById(organizationId).select("githubOrganization").lean();
    if (!organization) throw new HttpError(404, "organization_not_found");
    if (
      organization.githubOrganization &&
      (installation.accountType !== "Organization" ||
        organization.githubOrganization.toLowerCase() !== installation.accountLogin.toLowerCase())
    ) {
      throw new HttpError(403, "installation_account_mismatch");
    }
    return installation;
  }

  async function refreshInstallation(
    organizationId: string,
    installationId: number,
    token: string,
  ) {
    try {
      const verified = await github.validateInstallation(token, installationId);
      const stored = await connectedInstallation(organizationId, installationId);
      if (
        verified.account.id !== stored.accountId ||
        verified.account.login.toLowerCase() !== stored.accountLogin.toLowerCase()
      ) {
        throw new HttpError(403, "installation_account_mismatch");
      }
      const repositories = await github.repositories(installationId);
      await GitHubInstallation.updateOne(
        { _id: stored._id },
        { $set: { status: "active", repositorySelection: verified.repository_selection } },
      );
      return { stored, repositories };
    } catch (error) {
      if (error instanceof HttpError && error.code === "installation_revoked") {
        await GitHubInstallation.updateOne(
          { organizationId, installationId },
          { $set: { status: "revoked" } },
        );
        await Repository.updateMany(
          { organizationId, installationId, connectionStatus: { $ne: "disconnected" } },
          { $set: { connectionStatus: "installation_revoked" } },
        );
      }
      throw error;
    }
  }

  return {
    async connect(
      access: Access,
      token: string,
      installationId: number,
      githubRepositoryId: number,
    ) {
      const { stored, repositories } = await refreshInstallation(
        access.organizationId,
        installationId,
        token,
      );
      const selected = repositories.find((repository) => repository.githubRepositoryId === githubRepositoryId);
      if (!selected) throw new HttpError(403, "repository_not_accessible");
      if (selected.ownerLogin.toLowerCase() !== stored.accountLogin.toLowerCase()) {
        throw new HttpError(403, "installation_account_mismatch");
      }
      const row = await Repository.findOne({
        organizationId: access.organizationId,
        githubRepositoryId,
      });
      if (row && row.connectionStatus !== "disconnected") {
        throw new HttpError(409, "repository_already_connected");
      }
      const repository =
        row ??
        new Repository({
          organizationId: access.organizationId,
          githubRepositoryId,
          installationId,
        });
      repository.installationId = installationId;
      updateMetadata(repository, selected);
      try {
        await repository.save();
      } catch (error) {
        if (isDuplicate(error)) throw new HttpError(409, "repository_already_connected");
        throw error;
      }
      return serialize(repository);
    },

    async list(organizationId: string) {
      const rows = await Repository.find({
        organizationId,
        connectionStatus: { $ne: "disconnected" },
      }).sort({ fullName: 1 });
      return rows.map(serialize);
    },

    async available(
      access: Access,
      token: string,
      installationId: number,
    ) {
      const { repositories } = await refreshInstallation(
        access.organizationId,
        installationId,
        token,
      );
      const connected = await Repository.find({
        organizationId: access.organizationId,
        connectionStatus: { $ne: "disconnected" },
      }).select("githubRepositoryId");
      const connectedIds = new Set(connected.map((row) => row.githubRepositoryId));
      const allowed = await connectedInstallation(access.organizationId, installationId);
      return repositories
        .filter((repository) => repository.ownerLogin.toLowerCase() === allowed.accountLogin.toLowerCase())
        .map((repository) => ({ ...repository, connected: connectedIds.has(repository.githubRepositoryId) }));
    },

    async details(repositoryId: string) {
      const row = await Repository.findById(repositoryId);
      if (!row || row.connectionStatus === "disconnected") {
        throw new HttpError(404, "repository_not_found");
      }
      return serialize(row);
    },

    async disconnect(repositoryId: string) {
      const row = await Repository.findById(repositoryId);
      if (!row || row.connectionStatus === "disconnected") {
        throw new HttpError(404, "repository_not_found");
      }
      row.connectionStatus = "disconnected";
      row.disconnectedAt = new Date();
      await row.save();
    },

    async updateSettings(
      access: Access,
      repositoryId: string,
      settings: Record<string, unknown>,
    ) {
      const row = await Repository.findOne({
        _id: repositoryId,
        organizationId: access.organizationId,
        connectionStatus: { $ne: "disconnected" },
      });
      if (!row) throw new HttpError(404, "repository_not_found");
      for (const key of ["mergeUsers", "reviewUsers", "administrators"] as const) {
        const users = settings[key];
        if (Array.isArray(users)) {
          const uniqueUsers = [...new Set(users.map(String))];
          const count = await OrganizationMember.countDocuments({
            organizationId: access.organizationId,
            userId: { $in: uniqueUsers },
          });
          if (count !== uniqueUsers.length) throw new HttpError(400, "invalid_organization_user");
        }
      }
      row.set("settings", { ...row.toObject().settings, ...settings, auditLogging: true });
      await row.save();
      return serialize(row);
    },

    async sync(access: Access, token: string, repositoryId: string) {
      const row = await Repository.findOne({
        _id: repositoryId,
        organizationId: access.organizationId,
        connectionStatus: { $ne: "disconnected" },
      });
      if (!row) throw new HttpError(404, "repository_not_found");
      const { repositories } = await refreshInstallation(
        access.organizationId,
        row.installationId,
        token,
      );
      const current = repositories.find((repo) => repo.githubRepositoryId === row.githubRepositoryId);
      if (!current) {
        row.connectionStatus = "access_removed";
        await row.save();
        return serialize(row);
      }
      updateMetadata(row, current);
      await row.save();
      return serialize(row);
    },
  };
}

export type RepositoryService = ReturnType<typeof repositoryService>;
