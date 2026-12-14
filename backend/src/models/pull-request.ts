import { Schema, model } from "mongoose";

const pullRequest = new Schema(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: "Repository", required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    githubRepositoryId: { type: Number, required: true },
    installationId: { type: Number, required: true },
    number: { type: Number, required: true },
    authorGithubId: { type: String, required: true },
    authorLogin: { type: String, required: true },
    sourceBranch: { type: String, required: true },
    targetBranch: { type: String, required: true },
    state: { type: String, enum: ["open", "closed"], required: true },
    merged: { type: Boolean, required: true, default: false },
    draft: { type: Boolean, required: true, default: false },
    headSha: { type: String, required: true },
    htmlUrl: { type: String, required: true },
    githubUpdatedAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false },
);

pullRequest.index({ repositoryId: 1, number: 1 }, { unique: true });
pullRequest.index({ organizationId: 1, repositoryId: 1, updatedAt: -1 });

export const PullRequest = model("PullRequest", pullRequest);
