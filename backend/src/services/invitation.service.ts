import { createHash } from "node:crypto";
import mongoose from "mongoose";
import type { Config } from "../config/env.js";
import type { Access } from "../middleware/organization.js";
import { OrganizationInvitation as Invitation } from "../models/organization-invitation.js";
import { OrganizationMember } from "../models/organization-member.js";
import { User, usernameCollation } from "../models/user.js";
import { digest, randomId } from "../utils/crypto.js";
import { HttpError } from "../utils/errors.js";
import type { CacheService } from "./cache.service.js";
import { duplicate, lockOrganization, mutate, person, personFields, type Person } from "./organization.service.js";

function hash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function pending() {
  return {status:"PENDING" as const,expiresAt:{$gt:new Date()}};
}

export function invitationService(config: Config, cache: CacheService) {
  // Reconstruct the token for the authenticated recipient's inbox without storing
  // the bearer value or sending it to the inviter. The nonce alone is insufficient.
  const tokenFor = (nonce: string, userId: string) =>
    digest(config.SESSION_SECRET, "invitation:" + userId + ":" + nonce);

  return {
    async create(access: Access,username: string) {
      const {organizationId,userId} = access;
      try {
        return await mutate(access,"invite",async () => {
          const users = await User.find({ username }).collation(usernameCollation).limit(2).lean();
          const recipient = users[0];
          if (!recipient) throw new HttpError(404,"user_not_found");
          if (users.length > 1) throw new HttpError(409,"ambiguous_username");
          const invitedUserId = recipient._id.toString();
          if (await OrganizationMember.exists({organizationId,userId:invitedUserId})) {
            throw new HttpError(409,"already_member");
          }
          await Invitation.updateMany({organizationId, invitedUserId, status:"PENDING",expiresAt:{$lte:new Date()}},
            {$set:{status:"EXPIRED"}});
          const nonce = randomId();
          const sent = await Invitation.create({
            organizationId, invitedUserId, invitedBy:userId, nonce,
            tokenHash:hash(tokenFor(nonce, invitedUserId)),
            expiresAt:new Date(Date.now()+config.INVITATION_TTL_SECONDS*1000),
          });
          return { id:sent._id.toString(), recipient:person(recipient), expiresAt:sent.expiresAt, createdAt:sent.createdAt };
        });
      } catch (error) {
        if (duplicate(error)) throw new HttpError(409,"already_invited");
        throw error;
      }
    },

    async sent(organizationId: string) {
      const rows = await Invitation.find({organizationId,...pending()}).sort({createdAt:-1})
        .populate<{invitedUserId:Person}>("invitedUserId",personFields);
      return rows.filter(row => row.invitedUserId).map(row => ({
        id:row._id.toString(),recipient:person(row.invitedUserId), expiresAt:row.expiresAt, createdAt:row.createdAt,
      }));
    },

    async inbox(userId: string) {
      const rows = await Invitation.find({invitedUserId:userId,...pending()}).select("+nonce")
        .sort({createdAt:-1})
        .populate<{organizationId: {name:string;slug:string;logoUrl:string|null}}>("organizationId","name slug logoUrl")
        .populate<{invitedBy:Person}>("invitedBy",personFields);
      return rows.filter(row => row.organizationId && row.invitedBy).map(row => ({
        id:row._id.toString(), organization:row.organizationId,
        inviter:person(row.invitedBy), expiresAt:row.expiresAt, token:tokenFor(row.nonce,userId),
      }));
    },

    async revoke(access: Access, invitationId: string) {
      await mutate(access,"invite",async () => {
        const row = await Invitation.findOneAndUpdate({_id:invitationId,organizationId:access.organizationId,...pending()},
          {$set:{status:"REVOKED"}});
        if (!row) throw new HttpError(404,"invitation_not_found");
      });
    },

    async respond(userId: string, token: string, accept: boolean) {
      const filter = {tokenHash:hash(token),invitedUserId:userId,status:"PENDING" as const};
      const initial = await Invitation.findOne(filter).select("organizationId").lean();
      if (!initial) throw new HttpError(404,"invitation_not_found");
      const organizationId = initial.organizationId.toString();
      try {
        await mongoose.connection.transaction(async () => {
          await lockOrganization(organizationId);
          const row = await Invitation.findOneAndUpdate({...filter,organizationId,...pending()},
            {$set:{status:accept?"ACCEPTED":"REJECTED"}});
          if (!row) throw new HttpError(410,"invitation_unavailable");
          if (accept) await OrganizationMember.create({organizationId,userId,role:"MEMBER"});
        });
      } catch(error) {
        if (duplicate(error)) throw new HttpError(409,"already_member");
        throw error;
      }
      if (accept) await cache.invalidateAccess(organizationId,userId);
      return organizationId;
    },
  };
}
