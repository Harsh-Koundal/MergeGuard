import mongoose from "mongoose";
import { AuthSession, LoginAttempt } from "../models/session.js";
import { User } from "../models/user.js";
import { Organization } from "../models/organization.js";
import { OrganizationMember } from "../models/organization-member.js";
import { OrganizationInvitation } from "../models/organization-invitation.js";
import { GitHubInstallation } from "../models/github-installation.js";
import { InstallationAttempt } from "../models/session.js";
import { Repository } from "../models/repository.js";
import { PullRequest } from "../models/pull-request.js";
import { WebhookDelivery } from "../models/webhook-delivery.js";
import { MergeAudit } from "../models/merge-audit.js";
import {
  ExtensionGrant,
  ExtensionSession,
} from "../models/extension-session.js";

export async function connectDatabase(uri: string) {
  mongoose.set("bufferCommands", false);
  // All Mongoose queries within connection.transaction share its session.
  mongoose.set("transactionAsyncLocalStorage", true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  // Ensure the unique identity constraint and TTL indexes exist before serving.
  await Promise.all([
    User.init(),
    AuthSession.init(),
    LoginAttempt.init(),
    Organization.init(),
    OrganizationMember.init(),
    OrganizationInvitation.init(),
  ]);
  await Promise.all([
    GitHubInstallation.init(),
    InstallationAttempt.init(),
    Repository.init(),
    PullRequest.init(),
    WebhookDelivery.init(),
    MergeAudit.init(),
    ExtensionGrant.init(),
    ExtensionSession.init(),
  ]);
}
