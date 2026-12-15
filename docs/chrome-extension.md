# Chrome extension

MergeGuard’s Chrome extension is a TypeScript Manifest V3 user-interface companion. It reads the GitHub PR URL to identify repository and PR coordinates, then asks the backend for the trusted user, repository connection state, MergeGuard permission, protected target, and current PR state. It does not read GitHub’s page DOM to identify a user.

The extension only injects on `https://github.com/*`. Its isolated shadow panel shows loading, offline, expired-session, unconnected-repository, unmanaged-branch, denied, and authorized states. For an open PR to a MergeGuard-managed protected branch, it hides only GitHub buttons with the specific merge action labels it recognizes. A user with merge permission can submit **Merge with MergeGuard**, which calls the existing server-authorized merge endpoint. The backend rechecks membership, permission, installation state, PR state, protected branch policy, approvals, CI checks, and GitHub mergeability. Hiding a button is presentation only; it is not an authorization control.

## Build and install locally

From the repository root:

```sh
npm ci
npm run build -w extension
```

The default build points to `http://localhost:4000` and the dashboard at `http://localhost:5173`. For a deployed API and dashboard, build with public origins:

```sh
MERGEGUARD_API_ORIGIN=https://api.example.com \
MERGEGUARD_DASHBOARD_URL=https://app.example.com \
npm run build -w extension
```

Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select `extension/dist`. The generated manifest grants only `storage`, GitHub host access, and access to the one configured MergeGuard API origin. Extension page CSP permits only packaged scripts and objects; there are no remote scripts, web-accessible resources, broad tab permissions, or content-script storage access.

Copy the extension’s 32-character ID shown on `chrome://extensions` to `CHROME_EXTENSION_ID` in the backend environment and restart the backend. The ID must contain lowercase characters `a` through `p`; the backend accepts requests only from that exact `chrome-extension://` origin. Do not leave this unset in deployments where the extension should be enabled.

## Connect and disconnect

1. Sign in to the MergeGuard dashboard and choose **Generate setup code** in the Chrome extension section.
2. Paste the code in the extension popup within two minutes. The code is single-use and expires no later than the dashboard session.
3. The extension exchanges it for an opaque MergeGuard bearer credential. That credential is kept only in `chrome.storage.session`, is not synced, is never a GitHub installation token, and is bounded by the parent dashboard session’s expiry.
4. Use **Disconnect** in the extension popup to revoke its server-side credential. Signing out of the dashboard invalidates extension sessions linked to that dashboard session.

The extension obtains the displayed username/profile from `GET /extension/me`. An expired or revoked credential is removed from session storage and the panel links back to the dashboard to reconnect. Network failures display a retry message and leave GitHub controls unchanged until the backend confirms the branch policy.

## Extension API

- `POST /extension/grants` creates a one-time code for the authenticated dashboard session.
- `POST /extension/session` exchanges the code from the configured extension origin.
- `GET /extension/me` returns the current server-verified MergeGuard user.
- `GET /extension/pull-request?owner=...&repo=...&number=...` returns permission and PR context.
- `POST /extension/logout` revokes the extension session.
- `POST /repositories/:repositoryId/pull-requests/:number/merge` accepts an extension bearer token but repeats all backend authorization and audit checks.

## Limitations

The extension does not install or modify the GitHub App, configure branch rules, or guarantee enforcement by hiding GitHub controls. Administrators can change or remove GitHub protection. Enforced deployments must follow the repository permissions and protection model in [README](../README.md#merge-enforcement-and-access-model). PR history is sourced from webhook deliveries; it is not backfilled when a repository connects.
