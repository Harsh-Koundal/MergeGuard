import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import mongoose from "mongoose";
import request from "supertest";
import { createApp } from "../src/app.js";
import { parseConfig } from "../src/config/env.js";
import { connectDatabase } from "../src/database/mongo.js";
import { GitHubInstallation } from "../src/models/github-installation.js";
import { Organization } from "../src/models/organization.js";
import { OrganizationMember } from "../src/models/organization-member.js";
import { Repository } from "../src/models/repository.js";
import {
  AuthSession,
  InstallationAttempt,
  LoginAttempt,
} from "../src/models/session.js";
import { User } from "../src/models/user.js";

const frontend = "http://localhost:5173";
const backend = "http://localhost:4000";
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
  GITHUB_WEBHOOK_SECRET: randomBytes(32).toString("hex"),
  GITHUB_APP_SETUP_URL: backend + "/github/installations/callback",
  GITHUB_APP_PRIVATE_KEY: privateKey,
  SESSION_SECRET: randomBytes(32).toString("hex"),
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
const profile = {
  id: 12345,
  login: "octo",
  avatar_url: "https://avatars.githubusercontent.com/u/12345",
  html_url: "https://github.com/octo",
};
const installation = {
  id: 9001,
  app_id: 123456,
  account: { id: 987, login: "octo", type: "User" },
  repository_selection: "selected",
};
const fixtureRepository = {
  id: 5678,
  name: "example",
  full_name: "octo/example",
  owner: { login: "octo" },
  description: "Test repository",
  private: true,
  default_branch: "main",
  html_url: "https://github.com/octo/example",
};
const tokens = {
  access_token: "test-user-token",
  token_type: "bearer",
  expires_in: 3600,
};
let mongo: MongoMemoryReplSet;
let currentProfile = profile;
let appInstallationStatus = 200;
let userCanAccessInstallation = true;
let availableRepositories = [fixtureRepository];
const userProfiles = new Map<string, typeof profile>();
let organizationId: string;
let adminId: string;
let memberId: string;

const github: typeof fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input.toString());
  const method = init?.method ?? "GET";
  if (
    url.hostname === "github.com" &&
    url.pathname === "/login/oauth/access_token"
  ) {
    const accessToken = `test-user-token-${currentProfile.id}`;
    userProfiles.set(accessToken, currentProfile);
    return Response.json({ ...tokens, access_token: accessToken });
  }
  if (url.hostname !== "api.github.com") {
    throw new Error("Unexpected GitHub request");
  }
  if (url.pathname === "/user") {
    const token = new Headers(init?.headers)
      .get("authorization")
      ?.replace("Bearer ", "");
    return Response.json(userProfiles.get(token ?? "") ?? currentProfile);
  }
  if (url.pathname === "/user/installations") {
    return Response.json({ total_count: 1, installations: [installation] });
  }
  if (url.pathname === "/user/installations/9001") {
    return userCanAccessInstallation
      ? Response.json(installation)
      : Response.json({ message: "Not Found" }, { status: 404 });
  }
  if (url.pathname === "/app/installations/9001") {
    return Response.json(
      installation,
      appInstallationStatus === 200
        ? undefined
        : { status: appInstallationStatus },
    );
  }
  if (
    url.pathname === "/app/installations/9001/access_tokens" &&
    method === "POST"
  ) {
    return Response.json({
      token: "installation-token",
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    });
  }
  if (url.pathname === "/installation/repositories") {
    return Response.json({
      total_count: availableRepositories.length,
      repositories: availableRepositories,
    });
  }
  throw new Error(`Unexpected GitHub API request: ${method} ${url.pathname}`);
};

const app = createApp(config, github);
const api = request(app);
const csrf = { Origin: frontend, "X-MergeGuard-CSRF": "1" };

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await connectDatabase(mongo.getUri());
});
beforeEach(async () => {
  await Promise.all([
    AuthSession.deleteMany({}),
    LoginAttempt.deleteMany({}),
    InstallationAttempt.deleteMany({}),
    GitHubInstallation.deleteMany({}),
    Repository.deleteMany({}),
    OrganizationMember.deleteMany({}),
    Organization.deleteMany({}),
    User.deleteMany({}),
  ]);
  currentProfile = profile;
  appInstallationStatus = 200;
  userCanAccessInstallation = true;
  availableRepositories = [fixtureRepository];
  userProfiles.clear();
  const owner = await User.create({
    githubId: "12345",
    username: "octo",
    avatarUrl: profile.avatar_url,
    profileUrl: profile.html_url,
  });
  const admin = await User.create({
    githubId: "23456",
    username: "admin",
    avatarUrl: profile.avatar_url,
    profileUrl: "https://github.com/admin",
  });
  const member = await User.create({
    githubId: "34567",
    username: "member",
    avatarUrl: profile.avatar_url,
    profileUrl: "https://github.com/member",
  });
  const organization = await Organization.create({
    name: "Test organization",
    slug: "test-organization",
    ownerUserId: owner._id,
  });
  organizationId = organization._id.toString();
  adminId = admin._id.toString();
  memberId = member._id.toString();
  await OrganizationMember.create([
    { organizationId, userId: owner._id, role: "OWNER" },
    { organizationId, userId: admin._id, role: "ADMIN" },
    { organizationId, userId: member._id, role: "MEMBER" },
  ]);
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

async function signIn(loginProfile = profile) {
  currentProfile = loginProfile;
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

async function install(session: string) {
  const start = await api
    .get(`/github/installations/start?organizationId=${organizationId}`)
    .set("Cookie", session)
    .expect(302);
  const state = new URL(start.headers.location!).searchParams.get("state");
  assert.ok(state);
  const callback = await api
    .get(
      `/github/installations/callback?installation_id=9001&setup_action=install&state=${state}`,
    )
    .set("Cookie", session)
    .expect(303);
  assert.ok(callback.headers.location);
  assert.match(
    callback.headers.location,
    new RegExp(`/organizations/${organizationId}/repositories`),
  );
}

test("installation is validated against the user and App before repository selection", async () => {
  const session = await signIn();
  const list = await api
    .get(`/github/installations?organizationId=${organizationId}`)
    .set("Cookie", session)
    .expect(200);
  assert.equal(list.body.installations[0].installationId, installation.id);
  assert.equal(list.body.installations[0].status, "available");

  await install(session);
  const available = await api
    .get(
      `/github/installations/9001/repositories?organizationId=${organizationId}`,
    )
    .set("Cookie", session)
    .expect(200);
  assert.equal(
    available.body.repositories[0].fullName,
    fixtureRepository.full_name,
  );

  const deniedSession = await signIn();
  userCanAccessInstallation = false;
  const start = await api
    .get(`/github/installations/start?organizationId=${organizationId}`)
    .set("Cookie", deniedSession)
    .expect(302);
  const state = new URL(start.headers.location!).searchParams.get("state");
  assert.ok(state);
  await api
    .get(
      `/github/installations/callback?installation_id=9001&setup_action=install&state=${state}`,
    )
    .set("Cookie", deniedSession)
    .expect(303)
    .expect("Location", frontend + "/login?error=installation_access_denied");
  assert.equal(await GitHubInstallation.countDocuments(), 1);
});

test("connects accessible repositories, prevents duplicates, and disconnects cleanly", async () => {
  const session = await signIn();
  await install(session);
  const connected = await api
    .post(`/github/organizations/${organizationId}/repositories`)
    .set("Cookie", session)
    .set(csrf)
    .send({ installationId: 9001, githubRepositoryId: fixtureRepository.id })
    .expect(201);
  assert.equal(connected.body.repository.fullName, fixtureRepository.full_name);

  await api
    .post(`/github/organizations/${organizationId}/repositories`)
    .set("Cookie", session)
    .set(csrf)
    .send({ installationId: 9001, githubRepositoryId: fixtureRepository.id })
    .expect(409, { error: "repository_already_connected" });
  const list = await api
    .get(`/github/organizations/${organizationId}/repositories`)
    .set("Cookie", session)
    .expect(200);
  assert.equal(list.body.repositories.length, 1);
  await api
    .delete(`/github/repositories/${connected.body.repository.id}`)
    .set("Cookie", session)
    .set(csrf)
    .expect(204);
  await api
    .get(`/github/organizations/${organizationId}/repositories`)
    .set("Cookie", session)
    .expect(200, { repositories: [] });
  await api
    .post(`/github/organizations/${organizationId}/repositories`)
    .set("Cookie", session)
    .set(csrf)
    .send({ installationId: 9001, githubRepositoryId: fixtureRepository.id })
    .expect(201);
});

test("organization members cannot connect repositories and admins can", async () => {
  const ownerSession = await signIn();
  await install(ownerSession);

  const member = await User.findById(memberId).lean();
  assert.ok(member);
  const memberSession = await signIn({
    id: Number(member.githubId),
    login: member.username,
    avatar_url: member.avatarUrl,
    html_url: member.profileUrl,
  });
  await api
    .post(`/github/organizations/${organizationId}/repositories`)
    .set("Cookie", memberSession)
    .set(csrf)
    .send({ installationId: 9001, githubRepositoryId: fixtureRepository.id })
    .expect(403, { error: "forbidden" });

  const admin = await User.findById(adminId).lean();
  assert.ok(admin);
  const adminSession = await signIn({
    id: Number(admin.githubId),
    login: admin.username,
    avatar_url: admin.avatarUrl,
    html_url: admin.profileUrl,
  });
  const connected = await api
    .post(`/github/organizations/${organizationId}/repositories`)
    .set("Cookie", adminSession)
    .set(csrf)
    .send({ installationId: 9001, githubRepositoryId: fixtureRepository.id })
    .expect(201);
  const settings = await api
    .patch(`/github/repositories/${connected.body.repository.id}/settings`)
    .set("Cookie", adminSession)
    .set(csrf)
    .send({
      mergeGuardEnabled: true,
      protectedBranches: ["main"],
      mergeUsers: [memberId],
      administrators: [adminId],
      defaultMergePermission: "ASSIGNED_USERS",
      auditLogging: false,
    })
    .expect(200);
  assert.equal(settings.body.repository.settings.mergeGuardEnabled, true);
  assert.deepEqual(settings.body.repository.settings.protectedBranches, [
    "main",
  ]);
  assert.deepEqual(settings.body.repository.settings.mergeUsers, [memberId]);
  await api
    .patch(`/github/repositories/${connected.body.repository.id}/settings`)
    .set("Cookie", memberSession)
    .set(csrf)
    .send({ mergeGuardEnabled: false })
    .expect(403, { error: "forbidden" });
});

test("sync detects removed repository access and a revoked installation", async () => {
  const session = await signIn();
  await install(session);
  const created = await api
    .post(`/github/organizations/${organizationId}/repositories`)
    .set("Cookie", session)
    .set(csrf)
    .send({ installationId: 9001, githubRepositoryId: fixtureRepository.id })
    .expect(201);
  const id = created.body.repository.id as string;
  availableRepositories = [];
  const missing = await api
    .post(`/github/repositories/${id}/sync`)
    .set("Cookie", session)
    .set(csrf)
    .expect(200);
  assert.equal(missing.body.repository.connectionStatus, "access_removed");

  availableRepositories = [fixtureRepository];
  await api
    .post(`/github/repositories/${id}/sync`)
    .set("Cookie", session)
    .set(csrf)
    .expect(200);
  appInstallationStatus = 404;
  await api
    .post(`/github/repositories/${id}/sync`)
    .set("Cookie", session)
    .set(csrf)
    .expect(404, { error: "installation_revoked" });
  const stored = await Repository.findById(id).lean();
  assert.equal(stored?.connectionStatus, "installation_revoked");
  const linked = await GitHubInstallation.findOne({ organizationId }).lean();
  assert.equal(linked?.status, "revoked");
});

test("organization management APIs return overview data and accept recipient-bound invitations", async () => {
  const ownerSession = await signIn();
  const overview = await api
    .get(`/organizations/${organizationId}/overview`)
    .set("Cookie", ownerSession)
    .expect(200);
  assert.equal(overview.body.organization.id, organizationId);
  assert.deepEqual(overview.body.counts, {
    repositories: 0,
    members: 3,
    installations: 0,
    openPullRequests: 0,
    recentMerges: 0,
  });
  const activity = await api
    .get(`/organizations/${organizationId}/pull-requests`)
    .set("Cookie", ownerSession)
    .expect(200);
  assert.deepEqual(activity.body, { pullRequests: [] });
  const audit = await api
    .get(`/organizations/${organizationId}/audit-logs`)
    .set("Cookie", ownerSession)
    .expect(200);
  assert.deepEqual(audit.body, { auditLogs: [] });

  const recipientProfile = {
    id: 45678,
    login: "newcomer",
    avatar_url: "https://avatars.githubusercontent.com/u/45678",
    html_url: "https://github.com/newcomer",
  };
  await User.create({
    githubId: "45678",
    username: recipientProfile.login,
    avatarUrl: recipientProfile.avatar_url,
    profileUrl: recipientProfile.html_url,
  });
  const sent = await api
    .post(`/organizations/${organizationId}/invitations`)
    .set("Cookie", ownerSession)
    .set(csrf)
    .send({ username: "newcomer" })
    .expect(201);
  assert.equal(sent.body.invitation.recipient.username, "newcomer");
  assert.equal("token" in sent.body.invitation, false);

  const recipientSession = await signIn(recipientProfile);
  const inbox = await api
    .get("/organizations/invitations/inbox")
    .set("Cookie", recipientSession)
    .expect(200);
  assert.equal(inbox.body.invitations.length, 1);
  await api
    .post("/organizations/invitations/respond")
    .set("Cookie", recipientSession)
    .set(csrf)
    .send({ token: inbox.body.invitations[0].token })
    .expect(200, { organizationId });
  const accepted = await api
    .get(`/organizations/${organizationId}/members`)
    .set("Cookie", recipientSession)
    .expect(200);
  assert.ok(
    accepted.body.members.some(
      (member: { username: string }) => member.username === "newcomer",
    ),
  );
});

test("member role changes require organization management permission", async () => {
  const ownerSession = await signIn();
  const member = await User.findById(memberId).lean();
  assert.ok(member);
  const memberSession = await signIn({
    id: Number(member.githubId),
    login: member.username,
    avatar_url: member.avatarUrl,
    html_url: member.profileUrl,
  });
  await api
    .delete(`/organizations/${organizationId}/members/${adminId}`)
    .set("Cookie", memberSession)
    .set(csrf)
    .expect(403, { error: "forbidden" });
  await api
    .patch(`/organizations/${organizationId}/members/${memberId}`)
    .set("Cookie", ownerSession)
    .set(csrf)
    .send({ role: "ADMIN" })
    .expect(204);
  const listed = await api
    .get(`/organizations/${organizationId}/members`)
    .set("Cookie", ownerSession)
    .expect(200);
  assert.equal(
    listed.body.members.find(
      (person: { userId: string }) => person.userId === memberId,
    ).role,
    "ADMIN",
  );
});
