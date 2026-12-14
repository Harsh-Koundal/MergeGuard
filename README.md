# MergeGuard

MergeGuard currently supports GitHub sign-in, a protected dashboard with the signed-in profile and session expiry, and logout. The React frontend and Express API use TypeScript and npm workspaces. MongoDB stores users, short-lived login attempts, and sessions.

## Local setup

Use Node.js 24.15+ on the 24.x line or Node.js 26+, npm, and a running MongoDB instance. Run the commands below from the repository root.

```sh
npm ci
cp .env.example .env
```

The default database URL is `mongodb://127.0.0.1:27017/mergeguard`. To start a local development database with Docker, you can use the following command. It binds MongoDB to loopback and stores data in a named volume.

```sh
docker run --name mergeguard-mongo -d -p 127.0.0.1:27017:27017 -v mergeguard-data:/data/db mongo:8
```

If you already have MongoDB, set `MONGODB_URI` in `.env` to the connection string for your database. The database account needs permission to create collections and indexes.

### Register a GitHub App

1. Open [GitHub App settings](https://github.com/settings/apps) and choose **New GitHub App**. Give the app a unique name.
2. Set **Homepage URL** to `http://localhost:5173` and **Callback URL** to `http://localhost:4000/auth/github/callback`.
3. Keep user access token expiration enabled. Leave **Request user authorization (OAuth) during installation** and **Enable Device Flow** unchecked. Clear **Active** under **Webhook**. This phase uses browser authorization only and needs no additional account, repository, or organization permissions.
4. Create the app. Copy the **Client ID** into `GITHUB_CLIENT_ID` and generate a **Client secret** for `GITHUB_CLIENT_SECRET`. The numeric App ID and a private key are unnecessary here.

See GitHub’s [registration instructions](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) and [user authorization flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app).

### Set the local secrets and start

Generate two independent random values. Put the first output in `SESSION_SECRET` and the second in `TOKEN_ENCRYPTION_KEY` in the root `.env`. Each must be 64 hexadecimal characters. Keep both stable across restarts. Never commit `.env`, paste credentials into frontend code, or prefix them with `VITE_`.

```sh
openssl rand -hex 32
openssl rand -hex 32
npm run dev
```

Open [MergeGuard](http://localhost:5173). The [API health check](http://localhost:4000/health) should return `{"status":"ok"}`. Use `localhost` consistently for browser URLs. Switching between `localhost` and `127.0.0.1` can prevent cookies from reaching the callback.

### Verify with your GitHub account

1. Choose **Login with GitHub**. Confirm the GitHub App name and authorize the app if prompted.
2. Check that `/dashboard` shows your username, avatar, GitHub profile link, and session expiry. Reload the page. Your profile should remain visible.
3. Click **Log out**, then visit `/dashboard` directly. The sign-in page should appear.
4. Sign in again. The existing MongoDB user should be updated under the same GitHub ID. To check revocation, revoke the app under GitHub **Settings → Applications → Authorized GitHub Apps**, then reload the dashboard.

## Configuration

The backend reads the root `.env` or process environment and validates it at startup. Vite reads `BACKEND_URL` when starting or building the frontend. Restart both workspaces after changing development URLs.

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | `development`, `test`, or `production` |
| `PORT` | Express loopback port, default example `4000` |
| `FRONTEND_URL` | Browser origin for CORS, CSRF validation, and redirects |
| `BACKEND_URL` | Public API origin used by the browser |
| `MONGODB_URI` | Database connection string including database name |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub App client credentials |
| `GITHUB_CALLBACK_URL` | Exact value of `BACKEND_URL` followed by `/auth/github/callback` |
| `SESSION_SECRET` | HMAC key for session and login-attempt lookups |
| `TOKEN_ENCRYPTION_KEY` | AES-256-GCM key for stored GitHub access tokens |

Use origins without a trailing slash or path. Keep the frontend and API on the same site, for example `https://app.example.com` and `https://api.example.com`. The browser uses `SameSite=Lax` cookies.

## API and session behavior

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/health` | Reports MongoDB connection readiness with 200 or 503 |
| GET | `/auth/github` | Starts GitHub authorization with random state and S256 PKCE |
| GET | `/auth/github/callback` | Validates and consumes the attempt, exchanges the code, retrieves the user, and redirects to the dashboard or a safe login error |
| GET | `/auth/me` | Returns `{ user: { githubId, username, avatarUrl, profileUrl }, expiresAt }` or 401 |
| POST | `/auth/logout` | Destroys the session, clears cookies, and returns 204. Requires the configured frontend `Origin` and `X-MergeGuard-CSRF: 1` |

- The login attempt expires after ten minutes. MongoDB atomically consumes the digest of the state and browser-bound PKCE verifier. Starting another login in the same browser replaces the verifier cookie.
- The backend upserts profiles by unique GitHub ID. Each login issues a new opaque session cookie. MongoDB stores a keyed digest of the cookie value and an encrypted access token bound to that session and user. The app discards refresh tokens.
- Sessions expire after eight hours or at GitHub token expiry, whichever comes first. Requests enforce expiry independently of MongoDB TTL cleanup. Users sign in again after expiry. Rotating either server key invalidates existing sessions.
- Each protected request checks the token against GitHub. Revocation or an identity mismatch ends the session. Temporary GitHub failures return 502 and preserve the session for retry. Logout remains independent of GitHub availability.
- Cookies are HttpOnly, host-only, and Secure over HTTPS. The frontend stores no tokens in browser storage. Unsafe requests require a matching Origin and a custom header. The OAuth callback uses state and PKCE. Request logs omit query strings, headers, and bodies.

## Tests and builds

```sh
npm run typecheck
npm test
npm run build
```

Tests use generated keys, simulated GitHub responses, and a disposable MongoDB instance. They require no GitHub credentials or local development database. The first test run downloads a MongoDB binary. For offline runs, set `MONGOMS_SYSTEM_BINARY` to an installed `mongod` executable. The test process must be able to open loopback ports.

To run the browser test, set `CHROMIUM_PATH` to a local Chrome or Chromium executable or install Playwright’s Chromium with `npx playwright-core install chromium`.

```sh
npm run test:browser
```

The browser test starts Vite, Express, and temporary MongoDB, intercepts GitHub authorization, and checks login, refresh, logout, direct navigation, and revocation. Set `SCREENSHOT_DIR` to capture the desktop and mobile views.

## Production

1. Set `NODE_ENV=production`, register the exact HTTPS callback in GitHub, and provide production credentials through the deployment environment. Use a protected MongoDB deployment and keep the session and encryption keys consistent across instances.
2. For one origin, set both URL variables to the same HTTPS origin. Run `npm ci` with development dependencies available, then `npm run build` and `npm start`. Express serves the compiled frontend including direct requests to `/login` and `/dashboard`. For separate same-site origins, build with the public `BACKEND_URL` and host `frontend/dist` on the frontend origin with SPA fallback to `index.html`.
3. Terminate TLS at a reverse proxy on the same host and forward requests to `127.0.0.1:PORT`. Overwrite `X-Forwarded-Proto` with the actual scheme, redirect HTTP traffic to HTTPS at the proxy, and exclude callback queries and cookies from proxy logs. Express trusts only loopback proxies and rejects insecure production requests.

## Project layout

- `backend/src` contains configuration, database connection, models, routes, controllers, services, middleware, utilities, types, and Zod validators.
- `frontend/src` contains the authentication client, routing, pages, shared components, and styles.
- `backend/tests` and `frontend/tests` contain the automated suites. `tests/browser.mjs` exercises both workspaces together.
