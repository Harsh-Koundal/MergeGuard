import { Schema, model } from "mongoose";

// Only keyed digests of the random browser credentials are persisted.
export const AuthSession = model(
  "Session",
  new Schema({
    _id: { type: String, required: true },
    githubId: { type: String, required: true },
    encryptedToken: { type: String, required: true },
    expiresAt: { type: Date, required: true, expires: 0 },
  }),
);

export const LoginAttempt = model(
  "LoginAttempt",
  new Schema({
    _id: { type: String, required: true },
    expiresAt: { type: Date, required: true, expires: 0 },
  }),
);

export const InstallationAttempt = model(
  "InstallationAttempt",
  new Schema({
    _id: { type: String, required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    expiresAt: { type: Date, required: true, expires: 0 },
  }),
);
