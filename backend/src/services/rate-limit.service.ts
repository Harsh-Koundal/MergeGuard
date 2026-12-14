import type { Config } from "../config/env.js";
import type { RedisConnection } from "../config/redis.js";

export type RatePolicy = "auth" | "api" | "sensitive";
type Counter = { count: number; until: number };

// Set the expiry and return the remaining window in the same atomic operation.
// Rejected requests cannot extend the window.
const increment = `
  local count = redis.call('INCR', KEYS[1])
  if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
  return {count, redis.call('PTTL', KEYS[1])}
`;

export function rateLimitService(config: Config, redis: RedisConnection) {
  const windowMs = config.RATE_LIMIT_WINDOW_SECONDS * 1000;
  const limits = {
    auth: config.RATE_LIMIT_AUTH,
    api: config.RATE_LIMIT_API,
    sensitive: config.RATE_LIMIT_SENSITIVE,
  };
  const local = new Map<string, Counter>();

  function fallback(key: string) {
    const now = Date.now();
    let counter = local.get(key);
    if (!counter || counter.until <= now) {
      local.delete(key);
      if (local.size >= 10_000) local.delete(local.keys().next().value!);
      counter = { count: 0, until: now + windowMs };
      local.set(key, counter);
    }
    return [++counter.count, counter.until - now] as const;
  }

  return async (policy: RatePolicy, address: string) => {
    const key = redis.key("limit-" + policy, address);
    const result = await redis.run((client) =>
      client.eval(increment, { keys: [key], arguments: [String(windowMs)] }),
    );
    const [count, ttl] =
      Array.isArray(result) && typeof result[0] === "number" && typeof result[1] === "number"
        ? ([result[0], result[1]] as const)
        : fallback(key);
    const limit = limits[policy];
    return {
      allowed: count <= limit,
      limit,
      remaining: Math.max(0, limit - count),
      reset: Math.max(1, Math.ceil(ttl / 1000)),
    };
  };
}
