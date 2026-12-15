# MergeGuard

MergeGuard supports GitHub sign-in, organization and repository management, signed GitHub webhooks, audited server controlled pull request merges, and a Manifest V3 Chrome companion. The React frontend, Express API, and extension use TypeScript and npm workspaces. MongoDB owns users, encrypted sessions, webhook receipts, pull request metadata, and merge audit records. Redis provides temporary OAuth state, profile caching, and shared request limits. See the [Redis integration guide](docs/redis.md) for the failure modes and reusable cache and state APIs.

## Local setup

Use Node.js 24.15+ on the 24.x line or Node.js 26+, npm, and Docker Compose or your own MongoDB and Redis services. Run the commands below from the repository root.

```sh
npm ci
cp .env.example .env
```

For local development with `npm run dev`, start MongoDB 8 and Redis 8 on loopback. Compose persists MongoDB data in a named volume. The Redis service is disposable and capped at 128 MiB.

```sh
docker compose up -d --wait mongo redis
docker compose ps
```

If you already have a MongoDB database, keep its `MONGODB_URI` and start only Redis with `docker compose up -d --wait redis`. The MongoDB account needs permission to create collections and indexes. Existing sessions remain valid with the same database and keys.

If Redis is already running, set `REDIS_URL` to that development instance and start only MongoDB with `docker compose up -d --wait mongo` if needed. For an isolated Redis on a different port, set `REDIS_HOST_PORT=6380` and `REDIS_URL=redis://127.0.0.1:6380` in `.env` before starting Compose. Use `docker compose down` to stop the Compose services.

### Register a GitHub App

1. Open [GitHub App settings](https://github.com/settings/apps) and choose **New GitHub App**. Give the app a unique name.
2. Set **Homepage URL** to `http://localhost:5173`, **Callback URL** to `http://localhost:4000/auth/github/callback`, and **Setup URL** to `http://localhost:4000/github/installations/callback`.
3. Keep user access token expiration enabled. Leave **Request user authorization (OAuth) during installation** and **Enable Device Flow** unchecked. Grant these repository permissions: **Metadata: Read-only**, **Contents: Read and write**, **Pull requests: Read and write**, **Checks: Read-only**, **Commit statuses: Read-only**, and **Administration: Read-only**. Contents and Pull requests let the installed App merge through GitHub; the read permissions let MergeGuard inspect protection, reviews, and CI results.
4. Enable the App webhook. Set its URL to `http://localhost:4000/webhooks/github`, choose a random secret for `GITHUB_WEBHOOK_SECRET`, and subscribe to **Pull request**, **Installation**, and **Installation repositories** events. Use the public HTTPS backend URL outside local development.
5. Create the app. Copy the **Client ID** into `GITHUB_CLIENT_ID`, create a **Client secret** for `GITHUB_CLIENT_SECRET`, copy the numeric **App ID** to `GITHUB_APP_ID`, and copy the app's URL slug (from `https://github.com/apps/<slug>`) to `GITHUB_APP_SLUG`. Generate a private key and set its contents as `GITHUB_APP_PRIVATE_KEY`. Set `GITHUB_APP_SETUP_URL` to the exact Setup URL above. The callback URL is for sign-in; the Setup URL is for the separate App installation flow.

See GitHub’s [registration instructions](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) and [user authorization flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app).

### Set the local secrets and start

Generate two independent random values. Put the first output in `SESSION_SECRET` and the second in `TOKEN_ENCRYPTION_KEY` in the root `.env`. Each must be 64 hexadecimal characters. Keep both stable across restarts. Never commit `.env`, paste credentials into frontend code, or prefix them with `VITE_`.

```sh
openssl rand -hex 32
openssl rand -hex 32
npm run dev
```

To run the complete stack in containers instead, finish the GitHub App and secret configuration in `.env`, then build and start every Compose service:

```sh
docker compose up --build -d --wait
```

The frontend image builds with `BACKEND_URL` (default `http://localhost:4000`); the backend container connects to MongoDB and Redis through their Compose service names. Stop the stack with `docker compose down`.

Open [MergeGuard](http://localhost:5173). The [API health check](http://localhost:4000/health) should return `{"status":"ok","redis":"up"}` with the services running. Use `localhost` consistently for browser URLs. Switching between `localhost` and `127.0.0.1` can prevent cookies from reaching the callback.

### Verify with your GitHub account

1. Choose **Login with GitHub**. Confirm the GitHub App name and authorize the app if prompted.
2. Check that `/dashboard` shows your username, avatar, GitHub profile link, and session expiry. Reload the page. Your profile should remain visible.
3. Click **Log out**, then visit `/dashboard` directly. The sign-in page should appear.
4. Sign in again. The existing MongoDB user should be updated under the same GitHub ID. To check revocation, revoke the app under GitHub **Settings → Applications → Authorized GitHub Apps**, then reload the dashboard.

Organization overview, members, installations, repositories, PR activity, and audit history are available from the authenticated workspace header. Feature details live in [Dashboard](docs/dashboard.md), [Organization management](docs/organization-management.md), [Repository management](docs/repository-management.md), [Pull request activity](docs/pull-request-activity.md), [Audit logs](docs/audit-logs.md), and [Chrome extension](docs/chrome-extension.md).

## Configuration

The backend reads the root `.env` or process environment and validates it at startup. Vite reads `BACKEND_URL` when starting or building the frontend. Restart both workspaces after changing development URLs.

| Variable                                                     | Purpose                                                                                                                             |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                   | `development`, `test`, or `production`                                                                                              |
| `HOST`                                                       | Backend listen address; defaults to loopback locally and uses `0.0.0.0` in the container                                             |
| `PORT`                                                       | Express loopback port, default example `4000`                                                                                       |
| `FRONTEND_URL`                                               | Browser origin for CORS, CSRF validation, and redirects                                                                             |
| `BACKEND_URL`                                                | Public API origin used by the browser                                                                                               |
| `MONGODB_URI`                                                | Database connection string including database name                                                                                  |
| `REDIS_URL`                                                  | Redis connection URL, e.g. `redis://127.0.0.1:6379`. Omit this variable to use MongoDB login attempts and process-local rate limits |
| `REDIS_PREFIX`                                               | Deployment key namespace, default `mergeguard`                                                                                      |
| `REDIS_HOST_PORT`                                            | Host port used only by Docker Compose                                                                                               |
| Timeouts, TTLs, rate limits                                  | All [defaults and units](docs/redis.md#configuration) are listed in `.env.example`                                                  |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`                   | GitHub App client credentials                                                                                                       |
| `GITHUB_CALLBACK_URL`                                        | Exact value of `BACKEND_URL` followed by `/auth/github/callback`                                                                    |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY` | App API credentials used to validate installations and mint installation tokens                                                     |
| `GITHUB_APP_SETUP_URL`                                       | Exact value of `BACKEND_URL` followed by `/github/installations/callback`                                                           |
| `GITHUB_WEBHOOK_SECRET`                                      | At least 32 characters; must match the GitHub App webhook secret                                                                    |
| `CHROME_EXTENSION_ID`                                        | Optional during development; exact 32-character Chrome extension ID (`a`–`p`) used to allow extension requests                      |
| `SESSION_SECRET`                                             | HMAC key for session and login-attempt lookups                                                                                      |
| `TOKEN_ENCRYPTION_KEY`                                       | AES-256-GCM key for stored GitHub access tokens                                                                                     |

The extension build accepts `MERGEGUARD_API_ORIGIN` and `MERGEGUARD_DASHBOARD_URL`; see the [extension guide](docs/chrome-extension.md#build-and-install-locally).

Use origins without a trailing slash or path. Keep the frontend and API on the same site, for example `https://app.example.com` and `https://api.example.com`. The browser uses `SameSite=Lax` cookies.

## API and session behavior

| Method              | Path                                                                    | Behavior                                                                                                                                         |
| ------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET                 | `/health`                                                               | Returns 200 when MongoDB is connected, including `degraded` during a Redis outage. Returns 503 if MongoDB is down                                |
| GET                 | `/health/redis`                                                         | Pings Redis and returns 200 for `up`, 503 for `down` or `disabled`                                                                               |
| GET                 | `/auth/github`                                                          | Starts GitHub authorization with random state and S256 PKCE                                                                                      |
| GET                 | `/auth/github/callback`                                                 | Validates and consumes the attempt, exchanges the code, retrieves the user, and redirects to the dashboard or a safe login error                 |
| GET                 | `/auth/me`                                                              | Returns `{ user: { githubId, username, avatarUrl, profileUrl }, expiresAt }` or 401                                                              |
| POST                | `/auth/logout`                                                          | Destroys the session, clears cookies, and returns 204. Requires the configured frontend `Origin` and `X-MergeGuard-CSRF: 1`                      |
| POST                | `/webhooks/github`                                                      | Verifies GitHub's raw body signature and processes pull request and installation events idempotently                                             |
| GET                 | `/organizations/:organizationId/overview`                               | Returns organization summary counts                                                                                                              |
| GET                 | `/organizations/:organizationId/members`                                | Lists members and their organization roles                                                                                                       |
| PATCH / DELETE      | `/organizations/:organizationId/members/:userId`                        | Changes or removes a member, subject to backend role checks                                                                                      |
| GET / POST / DELETE | `/organizations/:organizationId/invitations`                            | Lists, creates, or revokes pending invitations                                                                                                   |
| GET                 | `/organizations/:organizationId/pull-requests`                          | Lists recent webhook-backed pull request activity                                                                                                |
| GET                 | `/organizations/:organizationId/audit-logs`                             | Lists recent merge authorization and result records                                                                                              |
| GET                 | `/github/installations/start?organizationId=...`                        | Starts a state-bound GitHub App installation for an organization the user can manage                                                             |
| GET                 | `/github/installations/callback`                                        | Verifies the returned installation against both the signed-in user and the GitHub App                                                            |
| GET                 | `/github/installations?organizationId=...`                              | Lists this user's available installations and their status for a MergeGuard organization                                                         |
| GET                 | `/github/installations/:installationId/repositories?organizationId=...` | Lists repositories accessible to a connected installation                                                                                        |
| POST                | `/github/organizations/:organizationId/repositories`                    | Connects a selected repository after revalidating its installation access                                                                        |
| GET                 | `/github/organizations/:organizationId/repositories`                    | Lists repositories connected to an organization                                                                                                  |
| GET                 | `/github/repositories/:repositoryId`                                    | Returns connected repository details                                                                                                             |
| DELETE              | `/github/repositories/:repositoryId`                                    | Disconnects a repository                                                                                                                         |
| PATCH               | `/github/repositories/:repositoryId/settings`                           | Saves repository merge permissions, protected branch names, approval count, and CI check policies                                                |
| POST                | `/github/repositories/:repositoryId/sync`                               | Refreshes repository metadata and detects removed or revoked access                                                                              |
| POST                | `/repositories/:repositoryId/pull-requests/:number/merge`               | Authenticates a MergeGuard user, checks repository policy and GitHub protection, then merges with an installation token held only by the backend |
| POST                | `/extension/grants`                                                     | Issues a single-use, short-lived code to the authenticated dashboard session                                                                     |
| POST                | `/extension/session`                                                    | Exchanges a grant from the configured Chrome extension origin                                                                                    |
| GET                 | `/extension/me`                                                         | Returns the current MergeGuard identity for the extension session                                                                                |
| GET                 | `/extension/pull-request`                                               | Returns server-calculated repository and PR context for a GitHub PR URL                                                                          |
| POST                | `/extension/logout`                                                     | Revokes the current extension session                                                                                                            |

GitHub sign-in does not install the GitHub App. An organization OWNER or ADMIN must start the installation flow and then select repositories explicitly. Only repositories visible through that installation can be connected.

### Merge enforcement and access model

MergeGuard authorizes each merge request on the backend. Organization owners receive `OWNER`, organization admins receive `ADMIN`, repository administrators receive `ADMIN`, selected merge users receive `MERGE`, selected review users receive `REVIEW`, and organization members otherwise receive `VIEW`. The repository default can also grant `MERGE` to all members or restrict it to assigned users or administrators. Client supplied roles are ignored.

For each managed target branch, configure GitHub classic branch protection with **Require a pull request before merging**, **Do not allow bypassing the above settings**, **Enforce for administrators**, and **Restrict who can push to matching branches**. The MergeGuard GitHub App must be the only allowed push actor; leave the allowed users and teams lists empty. Do not add users, teams, or other apps to pull request review bypass allowances. The merge endpoint verifies this configuration, requires the target branch to be listed in MergeGuard settings, checks configured approvals and CI checks, verifies GitHub reports the pull request as clean and mergeable, and submits the merge with a server side installation token. It also rejects branches with active GitHub rulesets because their bypass actors can be configured separately from classic branch protection. GitHub's `Contents: write` permission is required for the App to be the protected branch push actor and merge pull requests. See GitHub's [protected branch API](https://docs.github.com/en/rest/branches/branch-protection), [rules for a branch API](https://docs.github.com/en/rest/repos/rules#get-rules-for-a-branch), and [protected branch behavior](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).

Ordinary contributors can keep read or write access for collaboration, but must not be listed as protected branch push actors or branch protection bypass actors. Repository administrators remain trusted: they can change or remove GitHub protection. The endpoint fails closed if protection is missing, incomplete, or grants another push actor access. Merge enforcement currently requires organization-owned repositories with classic branch protection restrictions that expose the MergeGuard App as the sole push actor.

- The login attempt expires after ten minutes. Redis atomically consumes a one-time marker bound to OAuth state and the browser’s PKCE verifier. New attempts fall back to MongoDB if Redis is unavailable. If a pending Redis attempt is lost, start login again.
- The backend upserts profiles by unique GitHub ID. Each login issues a new opaque session cookie. MongoDB stores a keyed digest of the cookie value and an encrypted access token bound to that session and user. The app discards refresh tokens.
- Sessions expire after eight hours or at GitHub token expiry, whichever comes first. Requests enforce expiry independently of MongoDB TTL cleanup. Users sign in again after expiry. Rotating either server key invalidates existing sessions.
- Each protected request checks the token against GitHub. If GitHub returns an ETag, subsequent requests can reuse a cached public profile after GitHub confirms it is unchanged. Revocation or an identity mismatch ends the session. Temporary GitHub failures return 502 and preserve the session for retry. Logout remains independent of GitHub availability.
- Limits default to 30 sign-in requests, 120 general API reads, and 15 sensitive operations per client per minute. A 429 response includes `Retry-After` in seconds.
- Cookies are HttpOnly, host-only, and Secure over HTTPS. The dashboard frontend stores no tokens in browser storage. The Chrome extension keeps only its short-lived opaque MergeGuard bearer credential in `chrome.storage.session`; it never receives an installation token. Unsafe dashboard requests require a matching Origin and a custom header. The extension origin is exact-match configured, and merge requests still use the backend authorization path. The OAuth callback uses state and PKCE. Request logs omit query strings, headers, and bodies.

## Tests and builds

```sh
npm run typecheck
npm test
npm run build
```

Tests use generated keys, simulated GitHub responses, and disposable MongoDB instances; organization transaction tests run on a one-node replica set. They require no GitHub credentials or local development database. The first test run downloads a MongoDB binary. For offline runs, set `MONGOMS_SYSTEM_BINARY` to an installed `mongod` executable. The test process must be able to open loopback ports.

Run the separate integration suite against a development Redis server. It uses a random test namespace and expiring keys. The default endpoint is `redis://127.0.0.1:6379`. Supply `TEST_REDIS_URL` in the shell to change it.

```sh
npm run test:redis
```

To run the browser test, set `CHROMIUM_PATH` to a local Chrome or Chromium executable or install Playwright’s Chromium with `npx playwright-core install chromium`.

```sh
npm run test:browser
```

The browser test starts Vite, Express, and temporary MongoDB, intercepts GitHub authorization, and checks login, refresh, logout, direct navigation, and revocation. To include Redis, run `TEST_REDIS_URL=redis://127.0.0.1:6379 npm run test:browser`. Set `SCREENSHOT_DIR` to capture desktop and mobile views.

## Production

1. Set `NODE_ENV=production`, register the exact HTTPS callback in GitHub, and provide production credentials through the deployment environment. Use a protected MongoDB deployment and keep the session and encryption keys consistent across instances.
2. For one origin, set both URL variables to the same HTTPS origin. Run `npm ci` with development dependencies available, then `npm run build` and `npm start`. Express serves the compiled frontend including direct requests to `/login` and `/dashboard`. For separate same-site origins, build with the public `BACKEND_URL` and host `frontend/dist` on the frontend origin with SPA fallback to `index.html`.
3. Terminate TLS at a reverse proxy on the same host and forward requests to `127.0.0.1:PORT`. Overwrite `X-Forwarded-Proto` with the actual scheme and `X-Forwarded-For` with the verified client IP. Redirect HTTP to HTTPS and exclude callback queries and cookies from proxy logs. Express trusts only loopback proxies and rejects insecure production requests.
4. Use a private Redis endpoint with authenticated TLS (`rediss://`), a memory limit, and a unique prefix shared by all API workers. Monitor `/health/redis` separately from MongoDB readiness.

## Project layout

- `backend/src` contains configuration, database connection, models, routes, controllers, services, middleware, utilities, types, and Zod validators.
- `frontend/src` contains the authentication client, routing, pages, shared components, and styles.
- `extension/src` contains the Manifest V3 background worker, GitHub PR content script, and popup.
- `backend/tests`, `frontend/tests`, and `extension/tests` contain the automated suites. `tests/browser.mjs` exercises the dashboard and API together.
