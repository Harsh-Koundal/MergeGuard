import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Config } from "../config/env.js";
import { GitHubInstallation } from "../models/github-installation.js";
import { PullRequest } from "../models/pull-request.js";
import { Repository } from "../models/repository.js";
import { WebhookDelivery } from "../models/webhook-delivery.js";
import { HttpError } from "../utils/errors.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const signature = /^sha256=[0-9a-f]{64}$/i;
const id = z.number().int().positive().safe();
const repository = z.object({
  id,
  name: z.string().min(1).max(100),
  full_name: z.string().min(1).max(255),
  owner: z.object({ login: z.string().min(1).max(255) }),
});
const installation = z.object({ id });
const pullRequestPayload = z.object({
  action: z.string().min(1).max(100),
  installation,
  repository,
  pull_request: z.object({
    number: id,
    user: z.object({ id, login: z.string().min(1).max(255) }),
    head: z.object({ ref: z.string().min(1).max(255), sha: z.string().min(1).max(100) }),
    base: z.object({ ref: z.string().min(1).max(255) }),
    state: z.enum(["open", "closed"]),
    merged: z.boolean(),
    draft: z.boolean(),
    html_url: z.string().url().max(2048),
    updated_at: z.string().datetime().optional(),
  }),
});
const installationPayload = z.object({
  action: z.string().min(1).max(100),
  installation,
});
const installationRepositoriesPayload = z.object({
  action: z.string().min(1).max(100),
  installation,
  repositories_added: z.array(z.object({ id })).optional().default([]),
  repositories_removed: z.array(z.object({ id })).optional().default([]),
});

const supportedEvents = new Set(["pull_request", "installation", "installation_repositories"]);
const leaseMs = 2 * 60_000;

function log(deliveryId: string | undefined, event: string | undefined, outcome: string) {
  console.info(JSON.stringify({ type: "github_webhook", deliveryId, event, outcome }));
}

function verify(secret: string, rawBody: Buffer, header: string | undefined) {
  if (!header || !signature.test(header)) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const actual = Buffer.from(header.slice("sha256=".length), "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function claim(deliveryId: string, event: string) {
  const now = new Date();
  const leaseId = randomUUID();
  const record = {
    event,
    leaseId,
    state: "PROCESSING" as const,
    attempts: 1,
    startedAt: now,
    finishedAt: null,
    outcome: null,
    errorCode: null,
  };
  try {
    await WebhookDelivery.create({ _id: deliveryId, ...record });
    return leaseId;
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === 11000)) throw error;
  }

  const retry = await WebhookDelivery.findOneAndUpdate(
    {
      _id: deliveryId,
      $or: [
        { state: "FAILED" },
        { state: "PROCESSING", startedAt: { $lt: new Date(now.getTime() - leaseMs) } },
      ],
    },
    {
      $set: { event, leaseId, state: "PROCESSING", startedAt: now, finishedAt: null, outcome: null, errorCode: null },
      $inc: { attempts: 1 },
    },
    { returnDocument: "after" },
  );
  if (retry) return leaseId;
  return null;
}

async function pullRequestEvent(payload: unknown) {
  const parsed = pullRequestPayload.safeParse(payload);
  if (!parsed.success) throw new HttpError(400, "invalid_webhook_payload");
  const { installation: appInstallation, repository: githubRepository, pull_request: pr } = parsed.data;
  const rows = await Repository.find({
    githubRepositoryId: githubRepository.id,
    installationId: appInstallation.id,
    connectionStatus: "connected",
  });
  if (rows.length === 0) return "repository_not_connected";

  for (const row of rows) {
    await PullRequest.findOneAndUpdate(
      { repositoryId: row._id, number: pr.number },
      {
        $set: {
          repositoryId: row._id,
          organizationId: row.organizationId,
          githubRepositoryId: githubRepository.id,
          installationId: appInstallation.id,
          number: pr.number,
          authorGithubId: String(pr.user.id),
          authorLogin: pr.user.login,
          sourceBranch: pr.head.ref,
          targetBranch: pr.base.ref,
          state: pr.state,
          merged: pr.merged,
          draft: pr.draft,
          headSha: pr.head.sha,
          htmlUrl: pr.html_url,
          githubUpdatedAt: pr.updated_at ? new Date(pr.updated_at) : null,
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true },
    );
  }
  return "pull_request_updated";
}

async function installationEvent(payload: unknown) {
  const parsed = installationPayload.safeParse(payload);
  if (!parsed.success) throw new HttpError(400, "invalid_webhook_payload");
  const { action, installation: appInstallation } = parsed.data;
  if (!["created", "deleted", "suspend", "unsuspend", "new_permissions_accepted"].includes(action)) {
    return "installation_action_ignored";
  }
  const revoked = action === "deleted" || action === "suspend";
  const installations = await GitHubInstallation.updateMany(
    { installationId: appInstallation.id },
    { $set: { status: revoked ? "revoked" : "active" } },
  );
  if (revoked) {
    await Repository.updateMany(
      { installationId: appInstallation.id, connectionStatus: { $ne: "disconnected" } },
      { $set: { connectionStatus: "installation_revoked" } },
    );
  } else if (action === "unsuspend") {
    await Repository.updateMany(
      { installationId: appInstallation.id, connectionStatus: "installation_revoked" },
      { $set: { connectionStatus: "access_removed" } },
    );
  }
  return installations.matchedCount ? "installation_updated" : "installation_not_linked";
}

async function installationRepositoriesEvent(payload: unknown) {
  const parsed = installationRepositoriesPayload.safeParse(payload);
  if (!parsed.success) throw new HttpError(400, "invalid_webhook_payload");
  const { installation: appInstallation, repositories_added: added, repositories_removed: removed } = parsed.data;
  const removedIds = removed.map((item) => item.id);
  const addedIds = added.map((item) => item.id);
  if (removedIds.length) {
    await Repository.updateMany(
      {
        installationId: appInstallation.id,
        githubRepositoryId: { $in: removedIds },
        connectionStatus: { $in: ["connected", "access_removed"] },
      },
      { $set: { connectionStatus: "access_removed" } },
    );
  }
  if (addedIds.length) {
    const activeInstallation = await GitHubInstallation.exists({
      installationId: appInstallation.id,
      status: "active",
    });
    if (activeInstallation) {
      await Repository.updateMany(
        {
          installationId: appInstallation.id,
          githubRepositoryId: { $in: addedIds },
          connectionStatus: "access_removed",
        },
        { $set: { connectionStatus: "connected" } },
      );
    }
  }
  return "installation_repositories_updated";
}

export function githubWebhookService(config: Config) {
  return {
    async receive(headers: { delivery?: string; event?: string; signature?: string }, rawBody: Buffer) {
      if (!verify(config.GITHUB_WEBHOOK_SECRET, rawBody, headers.signature)) {
        log(undefined, undefined, "rejected_invalid_signature");
        throw new HttpError(401, "invalid_webhook_signature");
      }
      if (!headers.event || !supportedEvents.has(headers.event)) {
        log(undefined, headers.event, "rejected_invalid_event");
        throw new HttpError(400, "invalid_webhook_event");
      }
      if (!headers.delivery || !uuid.test(headers.delivery)) {
        log(undefined, headers.event, "rejected_invalid_delivery");
        throw new HttpError(400, "invalid_webhook_delivery");
      }

      let payload: unknown;
      try {
        payload = JSON.parse(rawBody.toString("utf8"));
      } catch {
        log(headers.delivery, headers.event, "rejected_invalid_json");
        throw new HttpError(400, "invalid_webhook_payload");
      }

      const leaseId = await claim(headers.delivery, headers.event);
      if (!leaseId) {
        log(headers.delivery, headers.event, "duplicate_delivery");
        return "duplicate_delivery";
      }

      try {
        const outcome =
          headers.event === "pull_request"
            ? await pullRequestEvent(payload)
            : headers.event === "installation"
              ? await installationEvent(payload)
              : await installationRepositoriesEvent(payload);
        await WebhookDelivery.updateOne(
          { _id: headers.delivery, state: "PROCESSING", leaseId },
          { $set: { state: "SUCCEEDED", finishedAt: new Date(), outcome, errorCode: null } },
        );
        log(headers.delivery, headers.event, outcome);
        return outcome;
      } catch (error) {
        const clientError = error instanceof HttpError && error.status < 500;
        const errorCode = error instanceof HttpError ? error.code : "webhook_processing_failed";
        await WebhookDelivery.updateOne(
          { _id: headers.delivery, state: "PROCESSING", leaseId },
          { $set: { state: "FAILED", finishedAt: new Date(), errorCode } },
        );
        log(headers.delivery, headers.event, clientError ? "rejected_invalid_payload" : "processing_failed");
        if (clientError) throw error;
        throw new HttpError(500, "webhook_processing_failed");
      }
    },
  };
}

export type GitHubWebhookService = ReturnType<typeof githubWebhookService>;
