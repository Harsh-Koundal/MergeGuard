# Dashboard

The authenticated dashboard is the entry point for MergeGuard organization workspaces. It shows the signed-in GitHub profile and MergeGuard session expiry, organization summary counts, pending invitations, and the Chrome extension connection flow.

## Organization overview and switcher

The workspace header loads organizations available to the authenticated user. Selecting one opens its repository view; the header links to its repositories, members, and activity pages. The dashboard overview loads counts from `GET /organizations/:organizationId/overview` for repositories, members, active GitHub installations, open pull requests, and merges in the last seven days. Empty organizations can be created from **Organizations**.

All counts and page data come from authenticated API requests. A failed summary request leaves that organization’s individual count unavailable; the screen does not substitute fixture data.

## Invitations

Pending invitations for the signed-in user appear on the dashboard. Accept and decline actions post the recipient-bound invitation token to the backend. The token is returned only from that user’s invitation inbox, expires with the invitation, and is consumed once. Invitation acceptance updates organization membership on the backend before the dashboard refreshes.

## GitHub connection and sign out

The profile is taken from the server-verified GitHub session returned by `/auth/me`. The dashboard does not infer identity from GitHub page markup. Sign out revokes the server session; extension sessions linked to it also become invalid.

## Chrome extension setup code

Choose **Generate setup code** and enter the displayed one-time code in the extension popup. The code is valid for two minutes or until the current MergeGuard session expires, whichever comes first. It can be exchanged once for an extension session. See [Chrome extension setup](chrome-extension.md) for the build and browser installation steps.
