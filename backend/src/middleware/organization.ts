import type { RequestHandler } from "express";
import { OrganizationMember, type Role } from "../models/organization-member.js";
import { User } from "../models/user.js";
import { HttpError } from "../utils/errors.js";
import { id, validate } from "../validators/organization.js";

export type Action = "view" | "manageMembers" | "invite" | "edit" | "transfer" | "delete";

const allowed: Record<Action, readonly Role[]> = {
  view: ["OWNER","ADMIN","MEMBER"],
  manageMembers: ["OWNER","ADMIN"],
  invite: ["OWNER","ADMIN"],
  edit: ["OWNER"],
  transfer: ["OWNER"],
  delete: ["OWNER"],
};

export type Access = { organizationId: string; userId: string; role: Role };

declare global {
  namespace Express {
    interface Locals {
      userId: string;
      access: Access;
      githubToken: string;
    }
  }
}

export const identifyUser: RequestHandler = async (_req, res, next) => {
  const user = await User.findOne({githubId: res.locals.user.githubId}).select("_id").lean();
  if (!user) throw new HttpError(401, "unauthorized");
  res.locals.userId = user._id.toString();
  next();
};

export async function authorize(organizationId: string, userId: string, action: Action) {
  const member = await OrganizationMember.findOne({organizationId, userId}).select("role").lean();
  if (!member) throw new HttpError(404, "organization_not_found");
  if (!allowed[action].includes(member.role)) throw new HttpError(403, "forbidden");
  return { organizationId, userId, role: member.role };
}

export function membership(action: Action): RequestHandler {
  return async (req, res, next) => {
    const organizationId = validate(id, req.params.organizationId);
    res.locals.access = await authorize(organizationId, res.locals.userId, action);
    next();
  };
}
