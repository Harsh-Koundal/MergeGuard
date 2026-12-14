import { Schema, model } from "mongoose";

const invitation = new Schema({
  organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  invitedUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  invitedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  tokenHash: { type: String, required: true, unique: true, select: false },
  nonce: { type: String, required: true, select: false },
  status: { type: String, enum: ["PENDING", "ACCEPTED", "REJECTED", "REVOKED", "EXPIRED"], required: true, default: "PENDING" },
  expiresAt: { type: Date, required: true },
}, { timestamps: true, versionKey: false });

invitation.index({ organizationId: 1, invitedUserId: 1 }, {
  unique: true, partialFilterExpression: { status: "PENDING" },
});
invitation.index({ invitedUserId: 1, status: 1, expiresAt: 1 });
invitation.index({ organizationId: 1, status: 1, expiresAt: 1 });
// Enforce expiration at request time. Remove old records a day after their deadline.
invitation.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 });

export const OrganizationInvitation = model("OrganizationInvitation", invitation);
