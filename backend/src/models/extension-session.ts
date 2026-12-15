import { Schema, model } from "mongoose";

const grant = new Schema(
  {
    _id: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    parentSessionId: { type: String, required: true },
    sessionExpiresAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true, expires: 0 },
    createdAt: { type: Date, required: true, default: Date.now },
  },
  { versionKey: false },
);

const session = new Schema(
  {
    _id: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    parentSessionId: { type: String, required: true },
    expiresAt: { type: Date, required: true, expires: 0 },
    createdAt: { type: Date, required: true, default: Date.now },
  },
  { versionKey: false },
);

grant.index({ userId: 1, expiresAt: 1 });
session.index({ userId: 1, expiresAt: 1 });

export const ExtensionGrant = model("ExtensionGrant", grant);
export const ExtensionSession = model("ExtensionSession", session);
