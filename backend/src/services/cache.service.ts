import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { Config } from "../config/env.js";
import type { RedisConnection } from "../config/redis.js";
import { randomId } from "../utils/crypto.js";
import { publicProfile } from "../validators/github.js";

const maxBytes = 64 * 1024;
const profileEntry = z.object({
  etag: z
    .string()
    .min(1)
    .max(512)
    .regex(/^[\x20-\x7e]+$/),
  profile: publicProfile,
});

// Each snapshot is scoped to one viewer. Pass the authoritative version after
// a membership, role, or visibility change, even if Redis was down at the time.
type Lookup = {
  userId: string;
  revision: string;
} & (
  | { kind: "organization" | "permissions"; organizationId: string }
  | { kind: "repository"; repositoryId: string }
);

function decode(raw: string | null | undefined) {
  if (!raw || Buffer.byteLength(raw) > maxBytes) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

// Invalidation also deletes the lease. A slow loader can never publish using
// a lease that expired, was invalidated or now belongs to another process.
const publish = `
  if redis.call('GET', KEYS[2]) == ARGV[1] then
    if ARGV[2] ~= '' then redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3]) end
    redis.call('DEL', KEYS[2])
  end
`;

export function cacheService(config: Config, redis: RedisConnection) {
  const ttl = {
    repository: config.CACHE_REPOSITORY_TTL_SECONDS,
    organization: config.CACHE_ORGANIZATION_TTL_SECONDS,
    permissions: config.CACHE_PERMISSION_TTL_SECONDS,
  };
  const pending = new Map<string, { revision: string; promise: Promise<unknown> }>();

  async function invalidate(keys: string[]) {
    for (const key of keys) pending.delete(key);
    const removed = await redis.run((client) =>
      client.del(keys.flatMap((key) => [key, key + ":lease"])),
    );
    return removed !== undefined;
  }

  async function loadSnapshot<T>(
    key: string,
    scope: Lookup,
    schema: z.ZodType<T>,
    load: () => Promise<T>,
  ) {
    const envelope = z.object({ revision: z.literal(scope.revision), value: schema });
    async function read() {
      const raw = await redis.run((client) => client.get(key));
      return envelope.safeParse(decode(raw));
    }

    const cached = await read();
    if (cached.success) return cached.data.value;
    const owner = randomId();
    const lease = key + ":lease";
    const claimed = await redis.run((client) =>
      client.set(lease, owner, { condition: "NX", expiration: { type: "PX", value: 5000 } }),
    );
    if (claimed === null) {
      // Give a concurrent worker a short head start without blocking on a stalled loader.
      await delay(75);
      const shared = await read();
      if (shared.success) return shared.data.value;
    }
    if (!claimed) return schema.parse(await load());

    let encoded = "";
    try {
      const value = schema.parse(await load());
      const json = JSON.stringify({ revision: scope.revision, value });
      if (Buffer.byteLength(json) <= maxBytes) encoded = json;
      return value;
    } finally {
      await redis.run((client) =>
        client.eval(publish, {
          keys: [key, lease],
          arguments: [owner, encoded, String(ttl[scope.kind])],
        }),
      );
    }
  }

  return {
    async getProfile(sessionKey: string) {
      const key = redis.key("profile", sessionKey);
      return profileEntry.safeParse(decode(await redis.run((client) => client.get(key)))).data;
    },

    async putProfile(sessionKey: string, entry: z.infer<typeof profileEntry>) {
      const valid = profileEntry.safeParse(entry);
      if (!valid.success) return;
      const json = JSON.stringify(valid.data);
      if (Buffer.byteLength(json) > maxBytes) return;
      await redis.run((client) =>
        client.set(redis.key("profile", sessionKey), json, {
          expiration: { type: "EX", value: config.CACHE_PROFILE_TTL_SECONDS },
        }),
      );
    },

    async invalidateProfile(sessionKey: string) {
      await redis.run((client) => client.del(redis.key("profile", sessionKey)));
    },

    async getOrLoad<T>(scope: Lookup, schema: z.ZodType<T>, load: () => Promise<T>): Promise<T> {
      const id = scope.kind === "repository" ? scope.repositoryId : scope.organizationId;
      const key = redis.key(scope.kind, id, scope.userId);
      const active = pending.get(key);
      if (active?.revision === scope.revision) return schema.parse(await active.promise);
      const promise = loadSnapshot(key, scope, schema, load);
      if (pending.size < 256) pending.set(key, { revision: scope.revision, promise });
      try {
        return await promise;
      } finally {
        if (pending.get(key)?.promise === promise) pending.delete(key);
      }
    },

    invalidateAccess(organizationId: string, userId: string) {
      return invalidate(
        ["organization", "permissions"].map((kind) => redis.key(kind, organizationId, userId)),
      );
    },

    invalidateRepository(repositoryId: string, userId: string) {
      return invalidate([redis.key("repository", repositoryId, userId)]);
    },
  };
}

export type CacheService = ReturnType<typeof cacheService>;
