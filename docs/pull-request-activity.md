# Pull request activity

The organization activity view combines GitHub pull request metadata with the MergeGuard decision history. Pull request events are received at `POST /webhooks/github`, verified against the raw request body, and processed idempotently. The webhook stores the repository, installation, PR number, author, source and target branches, state, draft state, head SHA, URL, and GitHub update time.

The dashboard lists up to 50 most recently updated pull requests per organization. Each row links to the GitHub PR and shows its source and target branches, author, open/closed/merged state, and draft status. The extension fetches the live PR state from GitHub through the backend when a GitHub PR page is open.

Activity is populated from webhook deliveries. There is no historical pull request backfill when a repository is first connected; activity starts when GitHub delivers events for connected repositories. The endpoint accepts `limit` from 1 to 100 and defaults to 50.

API: `GET /organizations/:organizationId/pull-requests?limit=50` requires organization view access. Users cannot supply or override repository identity or authorization through the activity API.
