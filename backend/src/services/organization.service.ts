import { randomBytes } from "node:crypto";
import mongoose, { type Types } from "mongoose";
import type { z } from "zod";
import {
  authorize,
  type Access,
  type Action,
} from "../middleware/organization.js";
import { Organization } from "../models/organization.js";
import {
  OrganizationMember,
  type Role,
} from "../models/organization-member.js";
import { OrganizationInvitation } from "../models/organization-invitation.js";
import { Repository } from "../models/repository.js";
import { PullRequest } from "../models/pull-request.js";
import { MergeAudit } from "../models/merge-audit.js";
import { GitHubInstallation } from "../models/github-installation.js";
import { HttpError } from "../utils/errors.js";
import {
  type createOrganization,
  type updateOrganization,
  slugFromName,
} from "../validators/organization.js";
import type { CacheService } from "./cache.service.js";

type OrganizationRow = InstanceType<typeof Organization>;
export type Person = {
  _id: Types.ObjectId;
  username: string;
  githubId: string;
  avatarUrl: string;
  profileUrl: string;
};
export const personFields = "username githubId avatarUrl profileUrl";
export function person(user: Person) {
  return {
    userId: user._id.toString(),
    username: user.username,
    githubId: user.githubId,
    avatarUrl: user.avatarUrl,
    profileUrl: user.profileUrl,
  };
}

function summary(org: OrganizationRow, role: Role) {
  return {
    id: org._id.toString(),
    name: org.name,
    slug: org.slug,
    description: org.description,
    logoUrl: org.logoUrl,
    githubOrganization: org.githubOrganization,
    ownerUserId: org.ownerUserId.toString(),
    role,
    createdAt: org.createdAt,
    updatedAt: org.updatedAt,
  };
}

export function duplicate(error: unknown) {
  return (
    error instanceof mongoose.mongo.MongoServerError && error.code === 11000
  );
}

// All mutations, including invitation responses, write this common document.
// Concurrent role changes force a transaction retry with fresh authorization.
export async function lockOrganization(organizationId: string) {
  const org = await Organization.findByIdAndUpdate(
    organizationId,
    { $inc: { revision: 1 } },
    { returnDocument: "after" },
  );
  if (!org) throw new HttpError(404, "organization_not_found");
  return org;
}

export function mutate<T>(
  access: Access,
  action: Action,
  operation: (org: OrganizationRow) => Promise<T>,
) {
  return mongoose.connection.transaction(async () => {
    const org = await lockOrganization(access.organizationId);
    const current = await authorize(
      access.organizationId,
      access.userId,
      action,
    );
    if (
      current.role === "OWNER" &&
      org.ownerUserId.toString() !== access.userId
    ) {
      throw new HttpError(403, "forbidden");
    }
    return operation(org);
  });
}

async function create(
  userId: string,
  data: z.infer<typeof createOrganization>,
) {
  const base = data.slug ?? slugFromName(data.name);
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug =
      attempt === 0
        ? base
        : base.slice(0, 54).replace(/-$/, "") +
          "-" +
          randomBytes(4).toString("hex");
    try {
      return await mongoose.connection.transaction(async () => {
        const org = await Organization.create({
          ...data,
          slug,
          ownerUserId: userId,
        });
        await OrganizationMember.create({
          organizationId: org._id,
          userId,
          role: "OWNER",
        });
        return summary(org, "OWNER");
      });
    } catch (error) {
      if (!duplicate(error)) throw error;
      if (data.slug) break;
    }
  }
  throw new HttpError(409, "slug_taken");
}

async function list(userId: string) {
  const memberships = await OrganizationMember.find({ userId })
    .sort({ createdAt: 1 })
    .populate<{ organizationId: OrganizationRow }>("organizationId");
  const organizations = memberships
    .filter((m) => m.organizationId)
    .map((m) => summary(m.organizationId, m.role));
  const pendingCount = await OrganizationInvitation.countDocuments({
    invitedUserId: userId,
    status: "PENDING",
    expiresAt: { $gt: new Date() },
  });
  return { organizations, userId, pendingCount };
}

async function details(access: Access) {
  const org = await Organization.findById(access.organizationId);
  if (!org) throw new HttpError(404, "organization_not_found");
  return summary(org, access.role);
}

async function overview(access: Access) {
  const { organizationId } = access;
  const [repositories, members, installations, openPullRequests, recentMerges] =
    await Promise.all([
      Repository.countDocuments({
        organizationId,
        connectionStatus: { $ne: "disconnected" },
      }),
      OrganizationMember.countDocuments({ organizationId }),
      GitHubInstallation.countDocuments({ organizationId, status: "active" }),
      PullRequest.countDocuments({
        organizationId,
        state: "open",
        merged: false,
      }),
      MergeAudit.countDocuments({
        organizationId,
        mergeResult: "MERGED",
        createdAt: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60_000) },
      }),
    ]);
  return {
    organization: await details(access),
    counts: {
      repositories,
      members,
      installations,
      openPullRequests,
      recentMerges,
    },
  };
}

async function update(
  access: Access,
  data: z.infer<typeof updateOrganization>,
) {
  try {
    return await mutate(access, "edit", async (org) => {
      org.set(data);
      await org.save();
      return summary(org, "OWNER");
    });
  } catch (error) {
    if (duplicate(error)) throw new HttpError(409, "slug_taken");
    throw error;
  }
}

async function members(organizationId: string, userId?: string) {
  const filter = { organizationId, ...(userId && { userId }) };
  const rows = await OrganizationMember.find(filter)
    .sort({ createdAt: 1 })
    .populate<{ userId: Person }>("userId", personFields);
  return rows
    .filter((row) => row.userId)
    .map((row) => ({
      ...person(row.userId),
      role: row.role,
      joinedAt: row.createdAt,
    }));
}

export function organizationService(cache: CacheService) {
  return {
    create,
    list,
    details,
    overview,
    update,
    members,

    async changeMember(
      access: Access,
      userId: string,
      role?: "ADMIN" | "MEMBER",
    ) {
      const { organizationId } = access;
      await mutate(access, "manageMembers", async (org) => {
        const member = await OrganizationMember.findOne({
          organizationId,
          userId,
        });
        if (!member) throw new HttpError(404, "member_not_found");
        if (
          userId === access.userId ||
          member.role === "OWNER" ||
          org.ownerUserId.toString() === userId
        ) {
          throw new HttpError(403, "protected_member");
        }
        if (role) {
          member.role = role;
          await member.save();
        } else {
          await member.deleteOne();
        }
      });
      await cache.invalidateAccess(organizationId, userId);
    },

    async transfer(access: Access, userId: string) {
      const { organizationId } = access;
      await mutate(access, "transfer", async (org) => {
        if (access.userId === userId)
          throw new HttpError(400, "invalid_successor");
        const successor = await OrganizationMember.findOne({
          organizationId,
          userId,
        });
        if (!successor) throw new HttpError(404, "member_not_found");
        await OrganizationMember.updateOne(
          { organizationId, userId: access.userId },
          { $set: { role: "ADMIN" } },
        );
        successor.role = "OWNER";
        await successor.save();
        org.set("ownerUserId", userId);
        await org.save();
      });
      await Promise.all([
        cache.invalidateAccess(organizationId, userId),
        cache.invalidateAccess(organizationId, access.userId),
      ]);
    },

    async remove(access: Access) {
      const { organizationId } = access;
      const users = await mutate(access, "delete", async (org) => {
        const ids = await OrganizationMember.distinct("userId", {
          organizationId,
        });
        await OrganizationInvitation.deleteMany({ organizationId });
        await OrganizationMember.deleteMany({ organizationId });
        await org.deleteOne();
        return ids;
      });
      for (let i = 0; i < users.length; i += 50) {
        await Promise.all(
          users
            .slice(i, i + 50)
            .map((userId) =>
              cache.invalidateAccess(organizationId, userId.toString()),
            ),
        );
      }
    },
  };
}
