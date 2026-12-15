# GitHub installation and repository management

Organization owners and admins connect the GitHub App, choose repositories visible to that installation, and configure MergeGuard branch policies. The dashboard reads installation and repository state from the backend; the extension does not manage installations.

## Installations and repository connections

From an organization’s **Repositories** page, start the GitHub App installation flow. The backend binds the flow to the organization and signed-in user, validates the returned installation against GitHub, and lists repositories accessible to it. Select each repository to connect it. **Sync** refreshes GitHub metadata and detects removed repository access or revoked installations. **Disconnect** removes it from MergeGuard management.

The GitHub App installation token is created on the backend and is never returned to the dashboard or Chrome extension.

## Repository settings

Repository settings include:

- MergeGuard management enabled or disabled.
- Protected target branch names.
- Per-user `MERGE`, `REVIEW`, and repository `ADMIN` assignments.
- Default merge permission (`ALL_MEMBERS`, `ASSIGNED_USERS`, `ADMINS_ONLY`, or `NONE`).
- Required approving review count and required CI check names.

Organization `OWNER` and `ADMIN` roles are authoritative. The API verifies selected users are organization members. `REVIEW` users can review but are not granted merge permission unless another rule grants it.

## GitHub enforcement

The dashboard settings alone cannot block a direct GitHub merge. To enforce MergeGuard for ordinary contributors, configure classic branch protection for every managed target branch: require pull requests, enforce protection for administrators, disable pull request bypass, and restrict branch pushes to the MergeGuard GitHub App only. Keep the allowed user and team lists empty and configure no other push or review-bypass actors. MergeGuard checks these settings and fails closed when the App is not the only permitted push actor. Branches with active GitHub rulesets are rejected because ruleset bypass permissions are separate.

Ordinary contributors may retain read or write access needed for collaboration, but GitHub protection must prevent their direct pushes or merges to managed branches. Repository administrators remain trusted actors who can change or remove protection. See the [merge enforcement and access model in README](../README.md#merge-enforcement-and-access-model) before enabling production enforcement.

## API

The `/github/installations` and `/github/organizations/:id/repositories` routes handle installation selection and repository connection. `GET /github/repositories/:repositoryId` returns repository details; `PATCH /github/repositories/:repositoryId/settings` updates its settings. Every mutation checks the caller’s organization role server-side.
