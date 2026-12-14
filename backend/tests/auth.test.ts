import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import mongoose from "mongoose";
import request from "supertest";
import { createApp } from "../src/app.js";
import { parseConfig } from "../src/config/env.js";
import { connectDatabase } from "../src/database/mongo.js";
import { AuthSession, LoginAttempt } from "../src/models/session.js";
import { User } from "../src/models/user.js";

const frontend = "http://localhost:5173";
const backend = "http://localhost:4000";
const env = {
  NODE_ENV: "test",
  RATE_LIMIT_AUTH: "1000",
  PORT: "4000",
  FRONTEND_URL: frontend,
  BACKEND_URL: backend,
  MONGODB_URI: "mongodb://127.0.0.1/test",
  GITHUB_CLIENT_ID: "test-client",
  GITHUB_CLIENT_SECRET: randomBytes(20).toString("hex"),
  GITHUB_CALLBACK_URL: backend + "/auth/github/callback",
  GITHUB_APP_ID: "123456",
  GITHUB_APP_SLUG: "mergeguard-test",
  GITHUB_WEBHOOK_SECRET: randomBytes(32).toString("hex"),
  GITHUB_APP_SETUP_URL: backend + "/github/installations/callback",
  GITHUB_APP_PRIVATE_KEY: "test-private-key",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
};
const config = parseConfig(env);
const profile = {
  id: 12345,
  login: "octo",
  avatar_url: "https://avatars.githubusercontent.com/u/12345",
  html_url: "https://github.com/octo",
  email: "private@example.test",
};
const tokens = {
  access_token: "test-access-token",
  token_type: "bearer",
  expires_in: 3600,
  refresh_token: "test-refresh-token",
};
let mongo: MongoMemoryServer;
let tokenReply: unknown;
let userReply: unknown;
let userStatus: number;
let exchangeRequests: URLSearchParams[];
let profileHeaders: Headers[];

const github: typeof fetch = async (url, init) => {
  assert.equal(init?.redirect, "error");
  if (url === "https://github.com/login/oauth/access_token") {
    assert.equal(init.method, "POST");
    assert.ok(init.body instanceof URLSearchParams);
    exchangeRequests.push(init.body);
    return Response.json(tokenReply);
  }
  assert.equal(url, "https://api.github.com/user");
  profileHeaders.push(new Headers(init.headers));
  return Response.json(userReply, { status: userStatus });
};
const app = createApp(config, github);
const api = request(app);

before(async () => {
  mongo = await MongoMemoryServer.create();
  await connectDatabase(mongo.getUri());
});
beforeEach(async () => {
  await Promise.all([AuthSession.deleteMany({}), LoginAttempt.deleteMany({}), User.deleteMany({})]);
  tokenReply = tokens;
  userReply = profile;
  userStatus = 200;
  exchangeRequests = [];
  profileHeaders = [];
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

function getCookie(response: request.Response, name: string) {
  const value = response.get("Set-Cookie")?.find((value) => value.startsWith(name + "="));
  assert.ok(value);
  assert.match(value, /HttpOnly/);
  assert.match(value, /SameSite=Lax/);
  return value.split(";")[0]!;
}

async function start() {
  const response = await api.get("/auth/github").expect(302);
  const location = new URL(response.headers.location!);
  const state = location.searchParams.get("state");
  assert.ok(state);
  const cookie = getCookie(response, "mg_verifier");
  return { cookie, location, state, path: "/auth/github/callback?code=sample&state=" + state };
}

async function login() {
  const { path, cookie } = await start();
  const response = await api
    .get(path)
    .set("Cookie", cookie)
    .expect(303)
    .expect("Location", frontend + "/dashboard");
  return getCookie(response, "mg_session");
}

const logoutHeaders = { Origin: frontend, "X-MergeGuard-CSRF": "1" };

test("health, security headers, strict CORS and anonymous access", async () => {
  await api.get("/health/redis").expect(503, { status: "disabled" });
  await api
    .get("/health")
    .expect(200, { status: "ok" })
    .expect("X-Content-Type-Options", "nosniff");
  await api
    .get("/auth/me")
    .set("Origin", frontend)
    .expect("Access-Control-Allow-Origin", frontend)
    .expect("Access-Control-Allow-Credentials", "true")
    .expect("Cache-Control", "no-store")
    .expect(401, { error: "unauthorized" });
  const response = await api.get("/auth/me").set("Origin", "https://untrusted.test").expect(401);
  assert.equal(response.get("Access-Control-Allow-Origin"), undefined);
  await api.get("/auth/logout").expect(404);
});

test("request errors do not echo rejected bodies", async () => {
  await api
    .post("/auth/logout")
    .set(logoutHeaders)
    .type("json")
    .send('{"private":')
    .expect(400, { error: "invalid_json" });
  await api
    .post("/auth/logout")
    .set(logoutHeaders)
    .send({ value: "x".repeat(17_000) })
    .expect(413, { error: "payload_too_large" });
});

test("App authorization, PKCE exchange, encrypted session and persistence across app instances", async () => {
  const { location, cookie, path, state } = await start();
  assert.equal(location.origin + location.pathname, "https://github.com/login/oauth/authorize");
  const params = location.searchParams;
  assert.equal(params.get("client_id"), env.GITHUB_CLIENT_ID);
  assert.equal(params.get("redirect_uri"), env.GITHUB_CALLBACK_URL);
  assert.equal(params.has("client_secret"), false);
  assert.equal(params.get("code_challenge_method"), "S256");
  const verifier = cookie.slice("mg_verifier=".length);
  assert.equal(
    params.get("code_challenge"),
    createHash("sha256").update(verifier).digest("base64url"),
  );
  const attempt = JSON.stringify(await LoginAttempt.findOne());
  assert.ok(!attempt.includes(verifier) && !attempt.includes(state));

  const response = await api
    .get(path)
    .set("Cookie", cookie)
    .expect(303)
    .expect("Location", frontend + "/dashboard");
  const session = getCookie(response, "mg_session");
  assert.equal(await LoginAttempt.countDocuments(), 0);
  assert.deepEqual(Object.fromEntries(exchangeRequests[0]!), {
    code: "sample",
    code_verifier: verifier,
    client_id: env.GITHUB_CLIENT_ID,
    client_secret: env.GITHUB_CLIENT_SECRET,
    redirect_uri: env.GITHUB_CALLBACK_URL,
  });
  assert.equal(profileHeaders[0]?.get("authorization"), "Bearer " + tokens.access_token);
  const user = await User.findOne().lean();
  assert.equal(user?.githubId, "12345");
  assert.equal(user?.username, profile.login);
  const stored = await AuthSession.findOne().lean();
  assert.ok(stored?.encryptedToken);
  assert.notEqual(stored._id, session.slice("mg_session=".length));
  assert.ok(stored.expiresAt.getTime() <= Date.now() + 3600_000);
  const restarted = request(createApp(config, github));
  const me = await restarted.get("/auth/me").set("Cookie", session).expect(200);
  assert.deepEqual(me.body, {
    user: {
      githubId: "12345",
      username: profile.login,
      avatarUrl: profile.avatar_url,
      profileUrl: profile.html_url,
    },
    expiresAt: stored.expiresAt.toISOString(),
  });
  const exposed = JSON.stringify([user, stored, response.headers, me.body]);
  for (const value of [
    tokens.access_token,
    tokens.refresh_token,
    env.GITHUB_CLIENT_SECRET,
    profile.email,
  ]) {
    assert.equal(exposed.includes(value), false);
  }
});

test("a returning GitHub ID updates the profile and rotates the old session", async () => {
  const old = await login();
  userReply = { ...profile, login: "renamed", html_url: "https://github.com/renamed" };
  const { path, cookie } = await start();
  const response = await api
    .get(path)
    .set("Cookie", cookie + "; " + old)
    .expect(303);
  const current = getCookie(response, "mg_session");
  assert.notEqual(old, current);
  assert.equal(await User.countDocuments(), 1);
  assert.equal((await User.findOne())?.username, "renamed");
  await api.get("/auth/me").set("Cookie", old).expect(401);
  await api.get("/auth/me").set("Cookie", current).expect(200);
});

test("state is bound to the originating browser, expires and cannot be replayed concurrently", async () => {
  const first = await start();
  const second = await start();
  const invalid = frontend + "/login?error=invalid_state";
  await api.get(first.path).expect("Location", invalid);
  await api.get(first.path).set("Cookie", second.cookie).expect("Location", invalid);
  assert.equal(exchangeRequests.length, 0);
  const callbacks = await Promise.all(
    [1, 2].map(() => api.get(first.path).set("Cookie", first.cookie)),
  );
  assert.deepEqual(callbacks.map((r) => r.headers.location).sort(), [
    frontend + "/dashboard",
    invalid,
  ]);
  await LoginAttempt.updateMany({}, { expiresAt: new Date(0) });
  await api.get(second.path).set("Cookie", second.cookie).expect("Location", invalid);
  assert.equal(exchangeRequests.length, 1);
});

test("missing, duplicate and conflicting parameters and denial fail before code exchange", async () => {
  const { path, cookie, state } = await start();
  for (const url of [
    "/auth/github/callback",
    "/auth/github/callback?code=ok",
    path + "&code=two",
    path + "&error=denied",
    path + "&state=" + state,
  ]) {
    await api
      .get(url)
      .set("Cookie", cookie)
      .expect(303)
      .expect("Location", frontend + "/login?error=invalid_callback");
  }
  await api
    .get("/auth/github/callback?state=" + state + "&error=access_denied&error_description=private")
    .set("Cookie", cookie)
    .expect("Location", frontend + "/login?error=access_denied");
  assert.equal(exchangeRequests.length, 0);
  assert.equal(await AuthSession.countDocuments(), 0);
});

test("invalid codes and malformed GitHub profiles never create users or sessions", async () => {
  tokenReply = { error: "bad_verification_code" };
  const first = await start();
  await api
    .get(first.path)
    .set("Cookie", first.cookie)
    .expect("Location", frontend + "/login?error=authorization_failed");
  tokenReply = tokens;
  userReply = { ...profile, html_url: "javascript:alert(1)" };
  const second = await start();
  await api
    .get(second.path)
    .set("Cookie", second.cookie)
    .expect("Location", frontend + "/login?error=github_unavailable");
  assert.equal(await User.countDocuments(), 0);
  assert.equal(await AuthSession.countDocuments(), 0);
});

test("logout requires the frontend origin and CSRF header, deletes the session and clears cookies", async () => {
  const session = await login();
  await api.post("/auth/logout").set("Cookie", session).set("Origin", frontend).expect(403);
  await api
    .post("/auth/logout")
    .set("Cookie", session)
    .set(logoutHeaders)
    .set("Origin", "https://untrusted.test")
    .expect(403);
  await api.get("/auth/me").set("Cookie", session).expect(200);
  userStatus = 503;
  const response = await api
    .post("/auth/logout")
    .set("Cookie", session)
    .set(logoutHeaders)
    .expect(204);
  assert.equal(getCookie(response, "mg_session"), "mg_session=");
  assert.equal(await AuthSession.countDocuments(), 0);
  await api.get("/auth/me").set("Cookie", session).expect(401);
  await api.post("/auth/logout").set(logoutHeaders).expect(204);
});

for (const condition of ["expired", "revoked", "tampered", "identity mismatch"]) {
  test(condition + " session is rejected and invalidated", async () => {
    const cookie = await login();
    if (condition === "expired") await AuthSession.updateOne({}, { expiresAt: new Date(0) });
    if (condition === "revoked") userStatus = 401;
    if (condition === "tampered") await AuthSession.updateOne({}, { encryptedToken: "altered" });
    if (condition === "identity mismatch") userReply = { ...profile, id: 456 };
    await api.get("/auth/me").set("Cookie", cookie).expect(401, { error: "authorization_expired" });
    assert.equal(await AuthSession.countDocuments(), 0);
  });
}

test("GitHub downtime does not invalidate a session", async () => {
  const cookie = await login();
  userStatus = 503;
  await api.get("/auth/me").set("Cookie", cookie).expect(502, { error: "github_unavailable" });
  userStatus = 200;
  await api.get("/auth/me").set("Cookie", cookie).expect(200);
});

test("configuration rejects unsafe settings and production requires HTTPS with secure cookies", async () => {
  assert.throws(() => parseConfig({ ...env, NODE_ENV: "production" }), /BACKEND_URL/);
  assert.throws(() => parseConfig({ ...env, SESSION_SECRET: "short" }), /SESSION_SECRET/);
  assert.throws(
    () => parseConfig({ ...env, TOKEN_ENCRYPTION_KEY: env.SESSION_SECRET }),
    /TOKEN_ENCRYPTION_KEY/,
  );
  assert.throws(
    () => parseConfig({ ...env, GITHUB_CALLBACK_URL: "https://malicious.test" }),
    /GITHUB_CALLBACK_URL/,
  );
  const production = parseConfig({
    ...env,
    NODE_ENV: "production",
    BACKEND_URL: "https://api.example.test",
    FRONTEND_URL: "https://app.example.test",
    GITHUB_CALLBACK_URL: "https://api.example.test/auth/github/callback",
    GITHUB_APP_SETUP_URL: "https://api.example.test/github/installations/callback",
  });
  const prod = request(createApp(production, github));
  await prod.get("/auth/github").expect(400);
  const response = await prod.get("/auth/github").set("X-Forwarded-Proto", "https").expect(302);
  assert.match(response.get("Set-Cookie")![0]!, /^__Host-mg_verifier=.*; Secure;/);
  assert.match(response.headers["strict-transport-security"] ?? "", /max-age=/);
  const verifier = getCookie(response, "__Host-mg_verifier");
  const state = new URL(response.headers.location!).searchParams.get("state");
  const callback = await prod
    .get("/auth/github/callback?code=test&state=" + state)
    .set("X-Forwarded-Proto", "https")
    .set("Cookie", verifier)
    .expect(303);
  const session = getCookie(callback, "__Host-mg_session");
  const cookie = callback.get("Set-Cookie")!.find((value) => value.startsWith(session))!;
  assert.match(cookie, /; Secure;/);
  assert.match(cookie, /; Path=\//);
  assert.doesNotMatch(cookie, /Domain=/);
  await prod.get("/auth/me").set("Cookie", session).set("X-Forwarded-Proto", "https").expect(200);
});
