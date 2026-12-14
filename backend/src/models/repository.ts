import { Schema, model } from "mongoose";

const settings = new Schema(
  {
    mergeGuardEnabled: { type: Boolean, default: false, required: true },
    protectedBranches: { type: [String], default: [] },
    mergeUsers: [{ type: Schema.Types.ObjectId, ref: "User" }],
    reviewUsers: [{ type: Schema.Types.ObjectId, ref: "User" }],
    administrators: [{ type: Schema.Types.ObjectId, ref: "User" }],
    defaultMergePermission: {
      type: String,
      enum: ["ALL_MEMBERS", "ASSIGNED_USERS", "ADMINS_ONLY", "NONE"],
      default: "ALL_MEMBERS",
      required: true,
    },
    auditLogging: { type: Boolean, default: true, required: true },
    requiredApprovals: { type: Number, min: 0, max: 6, default: 1, required: true },
    requiredChecks: { type: [String], default: [] },
  },
  { _id: false },
);

const repository = new Schema(
  {
    githubRepositoryId: { type: Number, required: true },
    name: { type: String, required: true },
    fullName: { type: String, required: true },
    ownerLogin: { type: String, required: true },
    description: { type: String, default: null },
    isPrivate: { type: Boolean, required: true },
    defaultBranch: { type: String, default: null },
    htmlUrl: { type: String, required: true },
    installationId: { type: Number, required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    connectionStatus: {
      type: String,
      enum: ["connected", "access_removed", "installation_revoked", "disconnected"],
      default: "connected",
      required: true,
    },
    settings: { type: settings, default: () => ({}) },
    disconnectedAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false },
);

repository.index(
  { organizationId: 1, githubRepositoryId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      connectionStatus: { $in: ["connected", "access_removed", "installation_revoked"] },
    },
  },
);
repository.index({ organizationId: 1, updatedAt: -1 });
repository.index({ installationId: 1, organizationId: 1 });

export const Repository = model("Repository", repository);
