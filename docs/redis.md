# Redis integration

## Ownership and lifecycle

MongoDB remains authoritative for users and sessions. Keeping the existing session schema avoids a forced sign-out during rollout and lets users log out even if Redis is unreachable. MongoDB’s existing session IDs, expiration checks, and AES-256-GCM token encryption remain in effect. Redis never receives GitHub access tokens, refresh tokens, or session cookies.

The Express process creates one `RedisConnection` from `backend/src/config/redis.ts`, awaits its initial connection attempt, and shares it with the services. The client uses [node-redis](https://redis.io/docs/latest/develop/clients/nodejs/produsage/). The server starts in degraded mode if the initial attempt fails. Reconnects use exponential backoff capped at five seconds plus jitter. The client disables offline queuing, caps pending commands at 512, and applies a deadline to in-flight commands. A timeout can occur after Redis has applied a command, so the application does not blindly retry writes.

On SIGINT or SIGTERM the API stops accepting requests, drains HTTP requests, and closes MongoDB and Redis. The Redis client gets up to one second to drain pending operations.

## Configuration

Use a standalone Redis 8 server as in [docker-compose.yaml](../docker-compose.yaml). The connection accepts `redis://` and `rediss://` URLs with optional percent-encoded credentials and a database number. In production use TLS, restrict network access, and keep credentials in deployment secrets.

| Environment variable | Default | Meaning |
| --- | --- | --- |
| `REDIS_URL` | Omitted in code, `redis://127.0.0.1:6379` in the example | Omission disables Redis, preserving existing MongoDB-only installations |
| `REDIS_HOST_PORT` | 6379 | Compose host port only |
| `REDIS_PREFIX` | mergeguard | Namespace, 1–48 letters, digits, underscores or hyphens |
| `REDIS_CONNECT_TIMEOUT_MS` | 1500 | Initial wait and connection timeout in milliseconds |
| `REDIS_COMMAND_TIMEOUT_MS` | 350 | Command deadline in milliseconds |
| `CACHE_PROFILE_TTL_SECONDS` | 300 | Per-session public profile and ETag |
| `CACHE_REPOSITORY_TTL_SECONDS` | 300 | Per-viewer repository metadata |
| `CACHE_ORGANIZATION_TTL_SECONDS` | 120 | Per-user organization lookup |
| `CACHE_PERMISSION_TTL_SECONDS` | 30 | Per-user permissions snapshot, at most 300 seconds |
| `INVITATION_TTL_SECONDS` | 86400 | One-time invitation marker, at most seven days |
| `VERIFICATION_TTL_SECONDS` | 600 | One-time verification marker, at most 30 minutes |
| `RATE_LIMIT_WINDOW_SECONDS` | 60 | Window length, at most one hour |
| `RATE_LIMIT_AUTH` | 30 | Combined login and callback requests per window |
| `RATE_LIMIT_API` | 120 | General reads per window |
| `RATE_LIMIT_SENSITIVE` | 15 | Logout and API writes per window |

The OAuth state lifetime stays at ten minutes to match the verifier cookie. Keys follow `<prefix>:<environment>:v1:<purpose>:<digest>`. The digest uses HMAC-SHA-256 with `SESSION_SECRET` over the purpose and an array of identifiers. Keep this secret stable and identical across workers. Separate deployments should use distinct prefixes and secrets. All application writes expire. Configure a memory budget and monitor rejected writes. Compose uses `noeviction` so cache pressure cannot silently discard authorization markers and rate counters.

## Profiles and revocation

The authorization callback fetches a fresh profile and upserts the user in MongoDB. The first protected request with a session stores the four public profile fields and ETag if GitHub supplies one. Subsequent checks send the bearer token and `If-None-Match` to GitHub. Only a [304 response](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests) permits reuse. A 200 response replaces the cached profile or drops it if there is no ETag. A 401 or identity mismatch destroys the session. Provider errors return 502 without exposing stale profile data.

The cache key is derived from the MongoDB session identifier. Logout, replacement login, and explicit invalidation delete the corresponding profile entry. If deletion fails, the expired or deleted MongoDB session still cannot authorize a request.

## Reusable lookups

`cacheService(config, redis)` exposes `getOrLoad` for future modules. Supply a stable viewer ID, entity ID, a revision from the authoritative data store, a Zod schema that selects only safe JSON fields, and a loader. Only an authenticated and authorized caller should access private metadata. Never use a cache hit alone to grant access.

```ts
const snapshot = await cache.getOrLoad(
  { kind: "permissions", organizationId, userId, revision: accessRevision },
  z.object({ canRead: z.boolean() }),
  () => readPermissionsFromMongo(organizationId, userId),
);
```

Use `organization` for an organization snapshot or `repository` with `repositoryId` for repository metadata. Use one consistent schema and a complete snapshot per kind, entity, and viewer. Include applicable membership, permission, and visibility versions in the revision. The caller must get the current revision independently of Redis.

After a durable membership or permission change, advance the access revision and call `await cache.invalidateAccess(organizationId, userId)` for each affected user. This removes both organization and permission entries and their active fill leases. When repository data or visibility changes, advance its revision and call `await cache.invalidateRepository(repositoryId, userId)` for affected viewers. A false return indicates the delete could not be confirmed. A newer revision makes older snapshots unusable even after a failed invalidation. These are hooks for future modules. This phase introduces no organization, repository, or invitation-management endpoints.

Cache reads validate the stored schema and revision. Oversized entries above 64 KiB bypass storage. The service coalesces up to 256 active lookups per process. A five-second Redis lease coordinates workers. Contenders wait 75 ms and recheck, then query the source directly if needed. A Lua script checks lease ownership before publishing. A loader that lost its lease cannot repopulate the invalidated entry. Origin failures propagate to the caller.

## Single-use state

`temporaryState(config, redis).issue(purpose, binding)` returns an opaque random value or `undefined` when storage fails. Use `invitation` with a durable invitation record ID, or `verification` with the intended account and action bound together. Store durable invitation details and status in MongoDB. Redis holds only the string `1` under a keyed digest. `consume(purpose, binding, value)` uses atomic [GETDEL](https://redis.io/docs/latest/commands/getdel/) and returns false for an expired, unavailable, reused, or mismatched marker. Future callers must still enforce the authoritative record’s status and expiry.

OAuth binds the marker to the browser’s PKCE verifier. If issuance fails, the API generates a different random state for the MongoDB fallback. That avoids issuing a nonce accepted by both stores after an ambiguous timeout. The callback also checks MongoDB on a Redis miss, allowing attempts from earlier deployments or an outage to complete. A pending Redis-only attempt lost before the callback requires a fresh login. Existing authenticated sessions remain usable.

## Limits and operations

The middleware groups addresses by IPv4 address or IPv6 /64. The production proxy must overwrite forwarded client IP headers. Only loopback proxies are trusted. Login and callback share one bucket, `GET /auth/me` and reads under `/api` use the general bucket, and logout and API writes share the sensitive bucket. Health checks, preflight requests, and static assets are exempt.

A Lua script increments a counter, sets the expiry on the first request, and returns the remaining window atomically. Limited endpoints expose `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset` in seconds until reset. Rejections return 429 with `Retry-After` in seconds and a JSON body containing `error: "rate_limited"` and `retryAfter`.

| Situation | API behavior |
| --- | --- |
| Redis responds to PING | `GET /health/redis` returns 200 with `up` |
| Redis disabled or unreachable | Redis probe returns 503 with `disabled` or `down`. Overall readiness stays 200 if MongoDB is connected and reports `degraded` for a configured outage |
| Redis operation fails | Cache reads fall through to the source. Rate limits use a local map capped at 10,000 counters per process. Independent fallback windows can allow extra requests across workers or transitions |
| Redis reconnects | Shared counters and cache operations resume automatically. In-memory counters are never copied back |
| MongoDB disconnected | Overall readiness returns 503. Redis cannot create a valid authenticated session by itself |

A successful PING checks connectivity only. Monitor application fallback warnings, Redis memory usage, command latency, rejected writes, and 429 rates. Use `npm run test:redis` against a development instance to check command behavior, including Lua operations, expiry, timeouts, and reconnection. The tests use a random prefix, close only their own client connection, and never flush a database.
