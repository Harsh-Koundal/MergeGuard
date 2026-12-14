import type { Types } from "mongoose";
import { OrganizationMember } from "../models/organization-member.js";
import type { Repository } from "../models/repository.js";

export const repositoryPermissions = ["OWNER", "ADMIN", "MERGE", "REVIEW", "VIEW"] as const;
export type RepositoryPermission = (typeof repositoryPermissions)[number];

export async function repositoryPermission(
  repository: InstanceType<typeof Repository>,
  userId: string | Types.ObjectId,
): Promise<RepositoryPermission | null> {
  const id = userId.toString();
  const membership = await OrganizationMember.findOne({
    organizationId: repository.organizationId,
    userId: id,
  })
    .select("role")
    .lean();
  if (!membership) return null;

  if (membership.role === "OWNER") return "OWNER";
  if (
    membership.role === "ADMIN" ||
    repository.settings.administrators.some((memberId) => memberId.toString() === id)
  ) {
    return "ADMIN";
  }
  if (repository.settings.mergeUsers.some((memberId) => memberId.toString() === id)) {
    return "MERGE";
  }
  if (
    repository.settings.defaultMergePermission === "ALL_MEMBERS"
  ) {
    return "MERGE";
  }
  if (
    repository.settings.reviewUsers.some((memberId) => memberId.toString() === id)
  ) {
    return "REVIEW";
  }
  // Organization members are allowed to read repository metadata by default.
  return "VIEW";
}

export function canMerge(permission: RepositoryPermission | null) {
  return permission === "OWNER" || permission === "ADMIN" || permission === "MERGE";
}
