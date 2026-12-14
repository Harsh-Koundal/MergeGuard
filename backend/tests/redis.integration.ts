import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import mongoose from "mongoose";
import request from "supertest";
import { z } from "zod";
import { createApp } from "../src/app.js";
import { parseConfig } from "../src/config/env.js";
import { RedisConnection } from "../src/config/redis.js";
import { connectDatabase } from "../src/database/mongo.js";
import { AuthSession, LoginAttempt } from "../src/models/session.js";
import { User } from "../src/models/user.js";
import { cacheService } from "../src/services/cache.service.js";
import { rateLimitService } from "../src/services/rate-limit.service.js";
import { temporaryState } from "../src/services/temporary-state.service.js";

const secret = () => randomBytes(32).toString("hex");
const env = {
  NODE_ENV: "test",
  PORT: "4000",
  FRONTEND_URL: "http://localhost:5173",
  BACKEND_URL: "http://localhost:4000",
  MONGODB_URI: "mongodb://127.0.0.1/test",
  GITHUB_CLIENT_ID: "test",
  GITHUB_CLIENT_SECRET: secret(),
  GITHUB_CALLBACK_URL: "http://localhost:4000/auth/github/callback",
  GITHUB_APP_ID: "123456",
  GITHUB_APP_SLUG: "mergeguard-test",
  GITHUB_APP_PRIVATE_KEY: "test-private-key",
  GITHUB_APP_SETUP_URL: "http://localhost:4000/github/installations/callback",
  GITHUB_WEBHOOK_SECRET: secret(),
  SESSION_SECRET: secret(),
  TOKEN_ENCRYPTION_KEY: secret(),
  REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6379",
  REDIS_PREFIX: "integration-" + randomBytes(8).toString("hex"),
  CACHE_REPOSITORY_TTL_SECONDS: "1",
  VERIFICATION_TTL_SECONDS: "1",
};
const config = parseConfig(env);
const redis = new RedisConnection(config);
const cache = cacheService(config, redis);
const state = temporaryState(config, redis);
const logoutHeaders = { Origin: config.FRONTEND_URL, "X-MergeGuard-CSRF": "1" };
let mongo: MongoMemoryServer;

async function eventually(condition: () => Promise<boolean>) {
  for (let retry = 0; retry < 100; retry++) {
    if (await condition()) return;
    await delay(50);
  }
  assert.fail("Redis condition timed out. Check TEST_REDIS_URL and server availability.");
}

before(async () => {
  await redis.start();
  await eventually(async () => (await redis.health()) === "up");
  mongo = await MongoMemoryServer.create();
  await connectDatabase(mongo.getUri());
});
after(async () => {
  await redis.close();
  await mongoose.disconnect();
  await mongo?.stop();
});

test("Redis health, configuration bounds and secret-safe errors", async () => {
  const api = request(createApp(config, fetch, redis));
  await api.get("/health").expect(200, { status: "ok", redis: "up" });
  await api.get("/health/redis").expect(200, { status: "up" });
  assert.throws(
    () => parseConfig({ ...env, CACHE_PERMISSION_TTL_SECONDS: "0" }),
    /CACHE_PERMISSION/,
  );
  assert.throws(() => parseConfig({ ...env, RATE_LIMIT_AUTH: "0" }), /RATE_LIMIT_AUTH/);
  assert.throws(() => parseConfig({ ...env, REDIS_URL: "https://user:private@localhost" }), {
    message: "Invalid or missing environment variables: REDIS_URL",
  });
});

test("a closed server socket reconnects automatically", async () => {
  const initial = await redis.run((client) => client.clientId());
  assert.ok(initial);
  // Close only this test connection from the server side.
  await redis.run((client) => client.sendCommand(["QUIT"]));
  await eventually(async () => {
    const next = await redis.run((client) => client.clientId());
    return next !== undefined && initial !== next;
  });
  assert.equal(await redis.health(), "up");
});

test("slow replies are bounded and a later PING recovers", async () => {
  const connection = new RedisConnection({ ...config, REDIS_COMMAND_TIMEOUT_MS: 100 });
  await connection.start();
  try {
    assert.equal(await connection.health(), "up");
    // A blocking read stalls only this test socket. The PING queues behind it.
    const blocked = connection.run((client) => client.blPop(connection.key("test-block"), 1));
    const started = performance.now();
    assert.equal(await connection.health(), "down");
    assert.ok(performance.now() - started < 800);
    await blocked;
    await eventually(async () => (await connection.health()) === "up");
  } finally {
    await connection.close();
  }
});

test("cache misses coalesce, hits cross service instances, and TTLs and manual invalidation work", async () => {
  const repo = {
    kind: "repository",
    repositoryId: "repo",
    userId: "member",
    revision: "v1",
  } as const;
  const schema = z.object({ name: z.string() });
  let calls = 0;
  async function load() {
    await delay(10);
    return { name: "metadata-" + ++calls };
  }
  const results = await Promise.all(
    Array.from({ length: 20 }, () => cache.getOrLoad(repo, schema, load)),
  );
  assert.ok(results.every((r) => r.name === "metadata-1"));
  const second = cacheService(config, redis);
  assert.equal((await second.getOrLoad(repo, schema, load)).name, "metadata-1");
  assert.equal(calls, 1);
  await delay(1100);
  assert.equal((await second.getOrLoad(repo, schema, load)).name, "metadata-2");
  assert.equal(await cache.invalidateRepository("repo", "member"), true);
  assert.equal((await second.getOrLoad(repo, schema, load)).name, "metadata-3");
  assert.equal(
    (await second.getOrLoad({ ...repo, userId: "other" }, schema, load)).name,
    "metadata-4",
  );
});

test("access changes invalidate both snapshots, including an in-flight permission load", async () => {
  const scope = { organizationId: "org", userId: "member", revision: "v1" };
  const org = { ...scope, kind: "organization" } as const;
  const permissions = { ...scope, kind: "permissions" } as const;
  await cache.getOrLoad(org, z.string(), async () => "member");
  await cache.getOrLoad(permissions, z.string(), async () => "write");
  assert.equal(await cache.getOrLoad(permissions, z.string(), async () => "read"), "write");
  assert.equal(await cache.invalidateAccess("org", "member"), true);
  assert.equal(await cache.getOrLoad(org, z.string(), async () => "removed"), "removed");
  assert.equal(await cache.getOrLoad(permissions, z.string(), async () => "none"), "none");
  const changed = { ...permissions, revision: "v2" };
  assert.equal(await cache.getOrLoad(changed, z.string(), async () => "read"), "read");

  const slow = { ...scope, userId: "other", kind: "permissions" } as const;
  let release!: () => void;
  let loading!: () => void;
  const started = new Promise<void>((resolve) => {
    loading = resolve;
  });
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const stale = cache.getOrLoad(slow, z.string(), async () => {
    loading();
    await blocked;
    return "old";
  });
  await started;
  await cache.invalidateAccess("org", "other");
  release();
  await stale;
  assert.equal(await cache.getOrLoad(slow, z.string(), async () => "new"), "new");
});

test("oversize results bypass Redis, corrupt cache entries reload, and loader errors propagate", async () => {
  const scope = {
    kind: "repository",
    repositoryId: "huge",
    userId: "member",
    revision: "1",
  } as const;
  const key = redis.key("repository", "huge", "member");
  await cache.getOrLoad(scope, z.string(), async () => "x".repeat(70_000));
  assert.equal(await redis.run((client) => client.get(key)), null);
  await redis.run((client) =>
    client.set(key, "{bad-json", { expiration: { type: "EX", value: 10 } }),
  );
  await assert.rejects(
    cache.getOrLoad(scope, z.string(), async () => {
      throw new Error("origin failed");
    }),
    /origin failed/,
  );
  assert.equal(await cache.getOrLoad(scope, z.string(), async () => "fixed"), "fixed");
});

test("temporary invitations and verification markers are bound, single-use and expiring", async () => {
  const nonce = await state.issue("invitation", "invite-record");
  assert.ok(nonce);
  const key = redis.key("state-invitation", "invite-record", nonce);
  assert.equal(await redis.run((client) => client.get(key)), "1");
  assert.equal(key.includes(nonce), false);
  assert.equal(await state.consume("invitation", "other", nonce), false);
  assert.equal(await state.consume("verification", "invite-record", nonce), false);
  const winners = await Promise.all(
    [1, 2].map(() => state.consume("invitation", "invite-record", nonce)),
  );
  assert.equal(winners.filter(Boolean).length, 1);
  const expired = await state.issue("verification", "verify");
  assert.ok(expired);
  await delay(1100);
  assert.equal(await state.consume("verification", "verify", expired), false);
});

test("Redis limits are atomic across workers, independent by operation and reset on expiry", async () => {
  const settings = {
    ...config,
    SESSION_SECRET: secret(),
    RATE_LIMIT_WINDOW_SECONDS: 1,
    RATE_LIMIT_API: 3,
    RATE_LIMIT_AUTH: 2,
    RATE_LIMIT_SENSITIVE: 1,
  };
  const connection = new RedisConnection(settings);
  await connection.start();
  try {
    await eventually(async () => (await connection.health()) === "up");
    const a = request(createApp(settings, fetch, connection));
    const b = request(createApp(settings, fetch, connection));
    const responses = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        (i % 2 ? a : b).get("/auth/me").set("X-Forwarded-For", "10.0.0." + i),
      ),
    );
    assert.equal(responses.filter((r) => r.status === 401).length, 3);
    assert.equal(responses.filter((r) => r.status === 429).length, 9);
    await a
      .get("/api/future")
      .expect(429)
      .expect("Retry-After", "1")
      .expect("RateLimit-Remaining", "0")
      .expect({ error: "rate_limited", retryAfter: 1 });
    await a.get("/auth/github").expect(302).expect("RateLimit-Limit", "2");
    await b.get("/auth/github/callback").expect(303);
    await a.get("/auth/github").expect(429);
    await a.post("/auth/logout").set(logoutHeaders).expect(204);
    await b.post("/api/future").set(logoutHeaders).expect(429);
    await a.get("/health").expect(200);
    await delay(1100);
    await b.get("/auth/me").expect(401).expect("RateLimit-Remaining", "2");
  } finally {
    await connection.close();
  }
});

const token = secret();
const etag = '"profile-version"';
let revoked = false;
let conditional = false;
const github: typeof fetch = async (url, options) => {
  if (url === "https://github.com/login/oauth/access_token") {
    return Response.json({ access_token: token, token_type: "bearer" });
  }
  const headers = new Headers(options?.headers);
  assert.equal(headers.get("authorization"), "Bearer " + token);
  conditional = headers.get("if-none-match") === etag;
  if (revoked) return Response.json({}, { status: 401 });
  if (conditional) return new Response(null, { status: 304 });
  return Response.json(
    {
      id: 42,
      login: "octo",
      avatar_url: "https://avatars.githubusercontent.com/u/42",
      html_url: "https://github.com/octo",
      email: "private@example.test",
    },
    { headers: { etag } },
  );
};
const api = request(createApp(config, github, redis));

function cookie(response: request.Response, name: string) {
  const value = response.get("Set-Cookie")?.find((c) => c.startsWith(name + "="));
  assert.ok(value);
  return value.split(";")[0]!;
}
async function begin() {
  const response = await api.get("/auth/github").expect(302);
  const nonce = new URL(response.headers.location!).searchParams.get("state");
  assert.ok(nonce);
  const verifier = cookie(response, "mg_verifier");
  return { nonce, verifier, path: "/auth/github/callback?code=sample&state=" + nonce };
}

test("a session issued before Redis was enabled works after rollout and logout invalidates it in both apps", async () => {
  const previous = request(createApp({ ...config, REDIS_URL: undefined }, github));
  const login = await previous.get("/auth/github").expect(302);
  const state = new URL(login.headers.location!).searchParams.get("state");
  const callback = await previous
    .get("/auth/github/callback?code=sample&state=" + state)
    .set("Cookie", cookie(login, "mg_verifier"))
    .expect(303);
  const original = cookie(callback, "mg_session");
  await api.get("/auth/me").set("Cookie", original).expect(200);
  await api.post("/auth/logout").set("Cookie", original).set(logoutHeaders).expect(204);
  await previous.get("/auth/me").set("Cookie", original).expect(401);
});

test("Redis OAuth is atomic and a cached ETag cannot bypass revocation", async () => {
  const { nonce, verifier, path } = await begin();
  assert.equal(await LoginAttempt.countDocuments(), 0);
  const key = redis.key("state-oauth", verifier.slice("mg_verifier=".length), nonce);
  assert.equal(await redis.run((client) => client.get(key)), "1");
  const callbacks = await Promise.all([1, 2].map(() => api.get(path).set("Cookie", verifier)));
  assert.equal(callbacks.filter((r) => r.headers.location?.endsWith("invalid_state")).length, 1);
  const session = cookie(
    callbacks.find((r) => r.headers.location?.endsWith("/dashboard"))!,
    "mg_session",
  );
  const me = () => api.get("/auth/me").set("Cookie", session);
  await me().expect(200);
  assert.equal(conditional, false);
  const stored = await AuthSession.findOne().lean();
  assert.ok(stored);
  const raw = await redis.run((client) => client.get(redis.key("profile", stored._id)));
  assert.ok(raw?.includes("octo"));
  assert.ok(!raw?.includes(token) && !raw?.includes("private@example.test"));
  const result = await me().expect(200);
  assert.equal(conditional, true);
  assert.equal(result.body.user.username, "octo");
  revoked = true;
  await me().expect(401);
  assert.equal(await cache.getProfile(stored._id), undefined);
  assert.equal(await AuthSession.countDocuments(), 0);
  assert.equal(await User.countDocuments(), 1);
  revoked = false;
});

test("outages preserve MongoDB sessions and login fallback, local limits remain active, and recovery works", async () => {
  const initial = await begin();
  const login = await api.get(initial.path).set("Cookie", initial.verifier).expect(303);
  const session = cookie(login, "mg_session");
  await api.get("/auth/me").set("Cookie", session).expect(200);
  const lost = await begin();
  await redis.close();
  await api
    .get(lost.path)
    .set("Cookie", lost.verifier)
    .expect("Location", config.FRONTEND_URL + "/login?error=invalid_state");
  await api.get("/health/redis").expect(503, { status: "down" });
  await api.get("/health").expect(200, { status: "degraded", redis: "down" });
  await api.get("/auth/me").set("Cookie", session).expect(200);
  assert.equal(conditional, false);
  const fallback = rateLimitService({ ...config, RATE_LIMIT_API: 1 }, redis);
  assert.equal((await fallback("api", "one")).allowed, true);
  assert.equal((await fallback("api", "one")).allowed, false);
  assert.equal((await fallback("api", "two")).allowed, true);
  assert.equal(await state.issue("verification", "user"), undefined);
  const pending = await begin();
  assert.equal(await LoginAttempt.countDocuments(), 1);
  await redis.start();
  await eventually(async () => (await redis.health()) === "up");
  const response = await api
    .get(pending.path)
    .set("Cookie", pending.verifier + "; " + session)
    .expect(303);
  const nextSession = cookie(response, "mg_session");
  assert.equal(await LoginAttempt.countDocuments(), 0);
  await api.get("/auth/me").set("Cookie", session).expect(401);
  await api.get("/auth/me").set("Cookie", nextSession).expect(200);
  await api.post("/auth/logout").set("Cookie", nextSession).set(logoutHeaders).expect(204);
  await api.get("/auth/me").set("Cookie", nextSession).expect(401);
});
