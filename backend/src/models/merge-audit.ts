import { Schema, model } from "mongoose";

const mergeAudit = new Schema(
  {
    action: { type: String, enum: ["MERGE_REQUEST"], required: true },
    requestingUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    repositoryId: { type: String, required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", default: null },
    pullRequestNumber: { type: Number, required: true },
    authorization: { type: String, enum: ["PENDING", "AUTHORIZED", "DENIED"], required: true },
    denialReason: { type: String, default: null },
    mergeResult: { type: String, enum: ["PENDING", "NOT_ATTEMPTED", "MERGED", "FAILED"], required: true },
    failureReason: { type: String, default: null },
    mergedSha: { type: String, default: null },
  },
  { timestamps: true, versionKey: false },
);

mergeAudit.index({ repositoryId: 1, pullRequestNumber: 1, createdAt: -1 });
mergeAudit.index({ requestingUserId: 1, createdAt: -1 });

export const MergeAudit = model("MergeAudit", mergeAudit);
