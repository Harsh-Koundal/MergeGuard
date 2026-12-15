# Audit logs

Every request to the MergeGuard merge endpoint records an audit entry before authorization runs. The entry includes the requesting user, repository, PR number, timestamp, authorization state, denial reason when applicable, merge outcome, and GitHub failure or merge SHA where available. The merge API also emits structured request, denial, failure, and success events to server logs.

The organization activity page shows the latest 50 entries by default. Denied requests are retained with `authorization: DENIED` and `mergeResult: NOT_ATTEMPTED`; authorized requests can finish as `MERGED` or `FAILED`. An installation or GitHub API failure is recorded against the user and repository request. The `auditLogging` repository setting is preserved for compatibility, but merge authorization and denial records remain enabled so security decisions are not silently omitted.

API: `GET /organizations/:organizationId/audit-logs?limit=50` requires organization view access and accepts a limit from 1 to 100. The route only returns records belonging to that organization. Disconnected repositories are identified as such if their details have been removed.
