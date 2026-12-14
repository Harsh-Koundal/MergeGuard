import { Schema, model } from "mongoose";

export const roles = ["OWNER", "ADMIN", "MEMBER"] as const;
export type Role = (typeof roles)[number];

const membership = new Schema({
  organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  role: { type: String, enum: roles, required: true },
}, { timestamps: true, versionKey: false });

membership.index({ organizationId: 1, userId: 1 }, { unique: true });
membership.index({ userId: 1, createdAt: 1 });
membership.index({ organizationId: 1 }, { unique: true, partialFilterExpression: { role: "OWNER" } });

export const OrganizationMember = model("OrganizationMember", membership);
