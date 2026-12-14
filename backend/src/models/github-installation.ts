import { Schema, model } from "mongoose";

const installation = new Schema(
  {
    installationId: { type: Number, required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    accountId: { type: Number, required: true },
    accountLogin: { type: String, required: true },
    accountType: { type: String, enum: ["User", "Organization"], required: true },
    status: { type: String, enum: ["active", "revoked"], default: "active", required: true },
    connectedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    repositorySelection: { type: String, enum: ["all", "selected"], required: true },
  },
  { timestamps: true, versionKey: false },
);

installation.index({ installationId:  1, organizationId: 1 }, { unique: true });

export const GitHubInstallation = model("GitHubInstallation", installation);
