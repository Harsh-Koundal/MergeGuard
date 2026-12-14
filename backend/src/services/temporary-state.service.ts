import type { Config } from "../config/env.js";
import type { RedisConnection } from "../config/redis.js";
import { randomId } from "../utils/crypto.js";
import { randomValue } from "../validators/github.js";

export const LOGIN_SECONDS = 600;
type Purpose = "oauth" | "invitation" | "verification";

// Store only a marker. The binding (e.g. a verifier or MongoDB invitation ID)
// and the random value must both be supplied again when consuming it.
export function temporaryState(config: Config, redis: RedisConnection) {
  const ttl = {
    oauth: LOGIN_SECONDS,
    invitation: config.INVITATION_TTL_SECONDS,
    verification: config.VERIFICATION_TTL_SECONDS,
  };
  return {
    async issue(purpose: Purpose, binding: string) {
      const value = randomId();
      const key = redis.key("state-" + purpose, binding, value);
      const saved = await redis.run((client) =>
        client.set(key, "1", {
          condition: "NX",
          expiration: { type: "EX", value: ttl[purpose] },
        }),
      );
      return saved === "OK" ? value : undefined;
    },

    async consume(purpose: Purpose, binding: string, value: string) {
      if (!randomValue.safeParse(value).success) return false;
      const key = redis.key("state-" + purpose, binding, value);
      return (await redis.run((client) => client.getDel(key))) === "1";
    },
  };
}
