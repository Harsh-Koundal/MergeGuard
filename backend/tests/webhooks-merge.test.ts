import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, randomBytes } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import mongoose from "mongoose";
import request from "supertest";
import { createApp } from "../src/app.js";
import { parseConfig } from "../src/config/env.js";
import { connectDatabase } from "../src/database/mongo.js";
import { GitHubInstallation } from "../src/models/github-installation.js";
import { MergeAudit } from "../src/models/merge-audit.js";
import { Organization } from "../src/models/organization.js";
import { OrganizationMember } from "../src/models/organization-member.js";
import { PullRequest } from "../src/models/pull-request.js";
import { Repository } from "../src/models/repository.js";
import {
  AuthSession,
  InstallationAttempt,
  LoginAttempt,
} from "../src/models/session.js";
import { User } from "../src/models/user.js";
import { WebhookDelivery } from "../src/models/webhook-delivery.js";
import {
  ExtensionGrant,
  ExtensionSession,
} from "../src/models/extension-session.js";

const frontend = "http://localhost:5173";
const backend = "http://localhost:4000";
const webhookSecret = randomBytes(32).toString("hex");
const extensionId = "abcdefghijklmnopabcdefghijklmnop";
const extensionOrigin = `chrome-extension://${extensionId}`;
const privateKey = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
}).privateKey;
const config = parseConfig({
  NODE_ENV: "test",
  PORT: "4000",
  FRONTEND_URL: frontend,
  BACKEND_URL: backend,
  MONGODB_URI: "mongodb://127.0.0.1/test",
  RATE_LIMIT_AUTH: "1000",
  RATE_LIMIT_API: "1000",
  RATE_LIMIT_SENSITIVE: "1000",
  GITHUB_CLIENT_ID: "test-client",
  GITHUB_CLIENT_SECRET: randomBytes(20).toString("hex"),
  GITHUB_CALLBACK_URL: backend + "/auth/github/callback",
  GITHUB_APP_ID: "123456",
  GITHUB_APP_SLUG: "mergeguard-test",
  GITHUB_APP_SETUP_URL: backend + "/github/installations/callback",
  GITHUB_APP_PRIVATE_KEY: privateKey,
  GITHUB_WEBHOOK_SECRET: webhookSecret,
  CHROME_EXTENSION_ID: extensionId,
  SESSION_SECRET: randomBytes(32).toString("hex"),
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});

const appInstallation = {
  id: 9001,
  app_id: 123456,
  account: { id: 987, login: "octo", type: "Organization" as const },
  repository_selection: "selected",
};
const profile = (id: number, login: string) => ({
  id,
  login,
  avatar_url: `https://avatars.githubusercontent.com/u/${id}`,
  html_url: `https://github.com/${login}`,
});
let activeProfile = profile(12345, "octo");
const profileByToken = new Map<string, ReturnType<typeof profile>>();
let mongo: MongoMemoryServer;
let organizationId: string;
let repositoryId: string;
let mergerUserId: string;
let viewerUserId: string;
let appInstallationStatus = 200;
let pullStatus = 200;
let pullState: "open" | "closed" = "open";
let baseBranch = "main";
let mergeable = true;
let mergeableState = "clean";
let protectionStatus = 200;
let protectionResponse: unknown;
let activeRules: unknown[];
let reviews: unknown[];
let checkRuns: unknown[];
let commitStatuses: unknown[];
const apiCalls: string[] = [];

const github: typeof fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input.toString());
  const method = init?.method ?? "GET";
  if (
    url.hostname === "github.com" &&
    url.pathname === "/login/oauth/access_token"
  ) {
    const token = `user-token-${activeProfile.id}`;
    profileByToken.set(token, activeProfile);
    return Response.json({
      access_token: token,
      token_type: "bearer",
      expires_in: 3600,
    });
  }
  if (url.hostname !== "api.github.com")
    throw new Error(`Unexpected host: ${url.hostname}`);
  apiCalls.push(`${method} ${url.pathname}`);
  if (url.pathname === "/user") {
    const token = new Headers(init?.headers)
      .get("authorization")
      ?.replace("Bearer ", "");
    return Response.json(profileByToken.get(token ?? "") ?? activeProfile);
  }
  if (url.pathname === "/app/installations/9001") {
    return appInstallationStatus === 200
      ? Response.json(appInstallation)
      : Response.json(
          { message: "Not Found" },
          { status: appInstallationStatus },
        );
  }
  if (
    url.pathname === "/app/installations/9001/access_tokens" &&
    method === "POST"
  ) {
    return Response.json({
      token: "server-only-installation-token",
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    });
  }
  if (url.pathname === "/repos/octo/example/pulls/42") {
    return pullStatus === 200
      ? Response.json({
          state: pullState,
          merged: false,
          draft: false,
          mergeable,
          mergeable_state: mergeableState,
          user: { id: 777 },
          base: { ref: baseBranch, repo: { id: 5678 } },
          head: { sha: "abc123" },
        })
      : Response.json({ message: "API failure" }, { status: pullStatus });
  }
  if (url.pathname === "/repos/octo/example/branches/main/protection") {
    return protectionStatus === 200
      ? Response.json(protectionResponse)
      : Response.json({ message: "Forbidden" }, { status: protectionStatus });
  }
  if (url.pathname === "/repos/octo/example/rules/branches/main")
    return Response.json(activeRules);
  if (url.pathname === "/repos/octo/example/pulls/42/reviews")
    return Response.json(reviews);
  if (url.pathname === "/repos/octo/example/commits/abc123/check-runs") {
    return Response.json({
      total_count: checkRuns.length,
      check_runs: checkRuns,
    });
  }
  if (url.pathname === "/repos/octo/example/commits/abc123/status") {
    return Response.json({ state: "success", statuses: commitStatuses });
  }
  if (
    url.pathname === "/repos/octo/example/pulls/42/merge" &&
    method === "PUT"
  ) {
    return Response.json({
      merged: true,
      sha: "merged-sha",
      message: "Pull Request successfully merged",
    });
  }
  throw new Error(`Unexpected GitHub API request: ${method} ${url.pathname}`);
};

const api = request(createApp(config, github));
const csrf = { Origin: frontend, "X-MergeGuard-CSRF": "1" };

before(async () => {
  mongo = await MongoMemoryServer.create();
  await connectDatabase(mongo.getUri());
});

beforeEach(async () => {
  await Promise.all([
    AuthSession.deleteMany({}),
    LoginAttempt.deleteMany({}),
    InstallationAttempt.deleteMany({}),
    GitHubInstallation.deleteMany({}),
    Repository.deleteMany({}),
    PullRequest.deleteMany({}),
    WebhookDelivery.deleteMany({}),
    MergeAudit.deleteMany({}),
    ExtensionGrant.deleteMany({}),
    ExtensionSession.deleteMany({}),
    OrganizationMember.deleteMany({}),
    Organization.deleteMany({}),
    User.deleteMany({}),
  ]);
  activeProfile = profile(12345, "octo");
  profileByToken.clear();
  apiCalls.length = 0;
  appInstallationStatus = 200;
  pullStatus = 200;
  pullState = "open";
  baseBranch = "main";
  mergeable = true;
  mergeableState = "clean";
  protectionStatus = 200;
  activeRules = [];
  protectionResponse = {
    enforce_admins: { enabled: true },
    required_status_checks: { contexts: ["build"], checks: [] },
    required_pull_request_reviews: {
      required_approving_review_count: 1,
      bypass_pull_request_allowances: { users: [], teams: [], apps: [] },
    },
    restrictions: {
      users: [],
      teams: [],
      apps: [{ slug: "mergeguard-test" }],
    },
  };
  reviews = [
    {
      state: "APPROVED",
      user: { id: 888 },
      submitted_at: new Date().toISOString(),
    },
  ];
  checkRuns = [];
  commitStatuses = [];

  const owner = await User.create({
    githubId: "12345",
    username: "octo",
    avatarUrl: activeProfile.avatar_url,
    profileUrl: activeProfile.html_url,
  });
  const merger = await User.create({
    githubId: "23456",
    username: "merger",
    avatarUrl: activeProfile.avatar_url,
    profileUrl: "https://github.com/merger",
  });
  const viewer = await User.create({
    githubId: "34567",
    username: "viewer",
    avatarUrl: activeProfile.avatar_url,
    profileUrl: "https://github.com/viewer",
  });
  const organization = await Organization.create({
    name: "Test organization",
    slug: "test-organization",
    ownerUserId: owner._id,
  });
  organizationId = organization._id.toString();
  mergerUserId = merger._id.toString();
  viewerUserId = viewer._id.toString();
  await OrganizationMember.create([
    { organizationId, userId: owner._id, role: "OWNER" },
    { organizationId, userId: merger._id, role: "MEMBER" },
    { organizationId, userId: viewer._id, role: "MEMBER" },
  ]);
  const installation = await GitHubInstallation.create({
    installationId: 9001,
    organizationId,
    accountId: appInstallation.account.id,
    accountLogin: appInstallation.account.login,
    accountType: appInstallation.account.type,
    status: "active",
    connectedBy: owner._id,
    repositorySelection: "selected",
  });
  const repository = await Repository.create({
    githubRepositoryId: 5678,
    name: "example",
    fullName: "octo/example",
    ownerLogin: "octo",
    description: "Test repository",
    isPrivate: true,
    defaultBranch: "main",
    htmlUrl: "https://github.com/octo/example",
    installationId: installation.installationId,
    organizationId,
    connectionStatus: "connected",
    settings: {
      mergeGuardEnabled: true,
      protectedBranches: ["main"],
      mergeUsers: [merger._id],
      reviewUsers: [],
      administrators: [],
      defaultMergePermission: "NONE",
      auditLogging: true,
      requiredApprovals: 1,
      requiredChecks: [],
    },
  });
  repositoryId = repository._id.toString();
});

after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

function cookie(response: request.Response, name: string) {
  const value = response
    .get("Set-Cookie")
    ?.find((item) => item.startsWith(name + "="));
  assert.ok(value);
  return value.split(";")[0]!;
}

async function signIn(user: { id: number; login: string }) {
  activeProfile = profile(user.id, user.login);
  const start = await api.get("/auth/github").expect(302);
  const state = new URL(start.headers.location!).searchParams.get("state");
  assert.ok(state);
  const verifier = cookie(start, "mg_verifier");
  const callback = await api
    .get(`/auth/github/callback?code=sample&state=${state}`)
    .set("Cookie", verifier)
    .expect(303);
  return cookie(callback, "mg_session");
}

function webhook(payload: unknown, event: string, delivery: string) {
  const body = JSON.stringify(payload);
  const signature =
    "sha256=" + createHmac("sha256", webhookSecret).update(body).digest("hex");
  return api
    .post("/webhooks/github")
    .set("Content-Type", "application/json")
    .set("X-GitHub-Event", event)
    .set("X-GitHub-Delivery", delivery)
    .set("X-Hub-Signature-256", signature)
    .send(body);
}

const prEvent = {
  action: "opened",
  installation: { id: 9001 },
  repository: {
    id: 5678,
    name: "example",
    full_name: "octo/example",
    owner: { login: "octo" },
  },
  pull_request: {
    number: 42,
    user: { id: 777, login: "contributor" },
    head: { ref: "feature", sha: "abc123" },
    base: { ref: "main" },
    state: "open",
    merged: false,
    draft: false,
    html_url: "https://github.com/octo/example/pull/42",
    updated_at: new Date().toISOString(),
  },
};

test("webhooks reject invalid signatures, validate delivery IDs, and process duplicate deliveries once", async () => {
  const delivery = "b1ed14b1-dae4-48d2-9f02-19765dd3a2b1";
  const invalid = await webhook(prEvent, "pull_request", delivery)
    .set("X-Hub-Signature-256", "sha256=" + "0".repeat(64))
    .expect(401, { error: "invalid_webhook_signature" });
  assert.equal(invalid.status, 401);
  await webhook(prEvent, "pull_request", "bad-delivery").expect(400, {
    error: "invalid_webhook_delivery",
  });
  await webhook(prEvent, "push", "a1ed14b1-dae4-48d2-9f02-19765dd3a2b1").expect(
    400,
    { error: "invalid_webhook_event" },
  );

  await webhook(prEvent, "pull_request", delivery).expect(202, {
    status: "pull_request_updated",
  });
  await webhook(prEvent, "pull_request", delivery).expect(202, {
    status: "duplicate_delivery",
  });
  assert.equal(await PullRequest.countDocuments(), 1);
  assert.equal((await PullRequest.findOne().lean())?.authorGithubId, "777");
  assert.equal((await PullRequest.findOne().lean())?.sourceBranch, "feature");
  const receipt = await WebhookDelivery.findById(delivery).lean();
  assert.equal(receipt?.state, "SUCCEEDED");
  assert.equal(receipt?.attempts, 1);
});

test("failed webhook deliveries can be retried safely", async () => {
  const delivery = "c1ed14b1-dae4-48d2-9f02-19765dd3a2b1";
  await webhook(
    { ...prEvent, pull_request: { ...prEvent.pull_request, number: "42" } },
    "pull_request",
    delivery,
  ).expect(400, { error: "invalid_webhook_payload" });
  assert.equal(
    (await WebhookDelivery.findById(delivery).lean())?.state,
    "FAILED",
  );
  await webhook(prEvent, "pull_request", delivery).expect(202, {
    status: "pull_request_updated",
  });
  assert.equal(
    (await WebhookDelivery.findById(delivery).lean())?.state,
    "SUCCEEDED",
  );
  assert.equal((await WebhookDelivery.findById(delivery).lean())?.attempts, 2);
  assert.equal(await PullRequest.countDocuments(), 1);
});

test("installation and repository access events update connection state idempotently", async () => {
  const accessEvent = {
    action: "removed",
    installation: { id: 9001 },
    repositories_added: [],
    repositories_removed: [{ id: 5678 }],
  };
  await webhook(
    accessEvent,
    "installation_repositories",
    "2b1ed14b-dae4-48d2-9f02-19765dd3a2b3",
  ).expect(202);
  assert.equal(
    (await Repository.findById(repositoryId).lean())?.connectionStatus,
    "access_removed",
  );

  const deleteEvent = { action: "deleted", installation: { id: 9001 } };
  await webhook(
    deleteEvent,
    "installation",
    "1b1ed14b-dae4-48d2-9f02-19765dd3a2b2",
  ).expect(202);
  assert.equal((await GitHubInstallation.findOne().lean())?.status, "revoked");
  assert.equal(
    (await Repository.findById(repositoryId).lean())?.connectionStatus,
    "installation_revoked",
  );
});

test("unauthorized members cannot merge and the denial is audited", async () => {
  const session = await signIn({ id: 34567, login: "viewer" });
  await api
    .post(`/repositories/${repositoryId}/pull-requests/42/merge`)
    .set("Cookie", session)
    .set(csrf)
    .send({ permissions: ["OWNER"] })
    .expect(403, { error: "merge_permission_required" });
  assert.equal(
    apiCalls.some((call) => call.includes("/pulls/42/merge")),
    false,
  );
  const audit = await MergeAudit.findOne().lean();
  assert.equal(audit?.requestingUserId.toString(), viewerUserId);
  assert.equal(audit?.authorization, "DENIED");
  assert.equal(audit?.denialReason, "merge_permission_required");
  assert.equal(audit?.mergeResult, "NOT_ATTEMPTED");
});

test("a MERGE user can merge through the App after policies and branch enforcement pass", async () => {
  const session = await signIn({ id: 23456, login: "merger" });
  const response = await api
    .post(`/repositories/${repositoryId}/pull-requests/42/merge`)
    .set("Cookie", session)
    .set(csrf)
    .send({ permissions: ["OWNER"] })
    .expect(200);
  assert.deepEqual(response.body.merge, {
    merged: true,
    sha: "merged-sha",
    targetBranch: "main",
    auditId: response.body.merge.auditId,
  });
  assert.equal(typeof response.body.merge.auditId, "string");
  assert.ok(apiCalls.includes("PUT /repos/octo/example/pulls/42/merge"));
  assert.equal(
    JSON.stringify(response.body).includes("server-only-installation-token"),
    false,
  );
  const audit = await MergeAudit.findOne().lean();
  assert.equal(audit?.requestingUserId.toString(), mergerUserId);
  assert.equal(audit?.authorization, "AUTHORIZED");
  assert.equal(audit?.mergeResult, "MERGED");
  assert.equal(audit?.mergedSha, "merged-sha");
});

test("merge rejects closed or invalid pull requests, missing permissions, unsafe rulesets, and policy failures", async () => {
  const session = await signIn({ id: 23456, login: "merger" });
  const path = `/repositories/${repositoryId}/pull-requests/42/merge`;
  pullState = "closed";
  await api
    .post(path)
    .set("Cookie", session)
    .set(csrf)
    .send({})
    .expect(409, { error: "pull_request_closed" });

  pullState = "open";
  baseBranch = "release";
  await api
    .post(path)
    .set("Cookie", session)
    .set(csrf)
    .send({})
    .expect(409, { error: "invalid_target_branch" });

  baseBranch = "main";
  protectionStatus = 403;
  await api
    .post(path)
    .set("Cookie", session)
    .set(csrf)
    .send({})
    .expect(403, { error: "github_permissions_missing" });

  protectionStatus = 200;
  activeRules = [{ type: "pull_request", ruleset_id: 42 }];
  await api
    .post(path)
    .set("Cookie", session)
    .set(csrf)
    .send({})
    .expect(409, { error: "github_ruleset_conflict" });
  activeRules = [];

  reviews = [];
  await api
    .post(path)
    .set("Cookie", session)
    .set(csrf)
    .send({})
    .expect(409, { error: "required_approvals_missing" });
  reviews = [
    {
      state: "APPROVED",
      user: { id: 888 },
      submitted_at: new Date().toISOString(),
    },
  ];

  await Repository.updateOne(
    { _id: repositoryId },
    { $set: { "settings.requiredChecks": ["build"] } },
  );
  await api
    .post(path)
    .set("Cookie", session)
    .set(csrf)
    .send({})
    .expect(409, { error: "required_checks_missing" });

  await Repository.updateOne(
    { _id: repositoryId },
    { $set: { "settings.requiredChecks": [] } },
  );
  mergeable = false;
  await api
    .post(path)
    .set("Cookie", session)
    .set(csrf)
    .send({})
    .expect(409, { error: "pull_request_not_mergeable" });
  assert.equal(await MergeAudit.countDocuments({ mergeResult: "FAILED" }), 7);
  assert.equal(
    apiCalls.some((call) => call.includes("/pulls/42/merge")),
    false,
  );
});

test("GitHub API failures and revoked installations fail closed and are audited", async () => {
  const session = await signIn({ id: 23456, login: "merger" });
  const path = `/repositories/${repositoryId}/pull-requests/42/merge`;
  pullStatus = 500;
  await api
    .post(path)
    .set("Cookie", session)
    .set(csrf)
    .send({})
    .expect(502, { error: "github_unavailable" });
  pullStatus = 200;
  appInstallationStatus = 404;
  await api
    .post(path)
    .set("Cookie", session)
    .set(csrf)
    .send({})
    .expect(404, { error: "installation_revoked" });
  assert.equal(
    await MergeAudit.countDocuments({
      authorization: "AUTHORIZED",
      mergeResult: "FAILED",
    }),
    2,
  );
});

async function extensionToken(user: { id: number; login: string }) {
  const session = await signIn(user);
  const issued = await api
    .post("/extension/grants")
    .set("Cookie", session)
    .set(csrf)
    .send({})
    .expect(201);
  const code = issued.body.grant.code as string;
  assert.match(code, /^[A-Za-z0-9_-]{43}$/);
  const exchanged = await api
    .post("/extension/session")
    .set("Origin", extensionOrigin)
    .send({ code })
    .expect(200);
  assert.equal(typeof exchanged.body.accessToken, "string");
  assert.notEqual(exchanged.body.accessToken, "server-only-installation-token");
  return { token: exchanged.body.accessToken as string, code, session };
}

test("extension grants exchange once, report trusted identity and expose repository policy context", async () => {
  const { token, code, session } = await extensionToken({
    id: 23456,
    login: "merger",
  });
  const stored = await ExtensionSession.findOne().lean();
  assert.ok(stored);
  assert.notEqual(stored._id, token);
  await api
    .post("/extension/session")
    .set("Origin", extensionOrigin)
    .send({ code })
    .expect(401, { error: "extension_grant_expired" });

  const me = await api
    .get("/extension/me")
    .set("Authorization", `Bearer ${token}`)
    .expect(200);
  assert.equal(me.body.user.username, "merger");
  const context = await api
    .get("/extension/pull-request?owner=octo&repo=example&number=42")
    .set("Authorization", `Bearer ${token}`)
    .expect(200);
  assert.equal(context.body.context.connected, true);
  assert.equal(context.body.context.managed, true);
  assert.equal(context.body.context.permission, "MERGE");
  assert.equal(context.body.context.canMerge, true);
  assert.equal(context.body.context.pullRequest.targetBranch, "main");
  assert.equal(
    JSON.stringify(context.body).includes("server-only-installation-token"),
    false,
  );
  await api
    .post("/auth/logout")
    .set("Cookie", session)
    .set(csrf)
    .send({})
    .expect(204);
  await api
    .get("/extension/me")
    .set("Authorization", `Bearer ${token}`)
    .expect(401, { error: "extension_session_expired" });
});

test("extension merge requests use server-side authorization and support an exact configured extension origin", async () => {
  const authorized = await extensionToken({ id: 23456, login: "merger" });
  const path = `/repositories/${repositoryId}/pull-requests/42/merge`;
  const merged = await api
    .post(path)
    .set("Origin", extensionOrigin)
    .set("Authorization", `Bearer ${authorized.token}`)
    .send({})
    .expect(200);
  assert.equal(merged.body.merge.merged, true);
  assert.equal(
    JSON.stringify(merged.body).includes("server-only-installation-token"),
    false,
  );

  await MergeAudit.deleteMany({});
  const unauthorized = await extensionToken({ id: 34567, login: "viewer" });
  await api
    .post(path)
    .set("Origin", extensionOrigin)
    .set("Authorization", `Bearer ${unauthorized.token}`)
    .send({})
    .expect(403, { error: "merge_permission_required" });
  assert.equal((await MergeAudit.findOne().lean())?.authorization, "DENIED");
});

test("extension context fails closed after GitHub App installation revocation", async () => {
  const { token } = await extensionToken({ id: 23456, login: "merger" });
  appInstallationStatus = 404;
  await api
    .get("/extension/pull-request?owner=octo&repo=example&number=42")
    .set("Authorization", `Bearer ${token}`)
    .expect(404, { error: "installation_revoked" });
});
