# Organization management

An organization groups members, GitHub App installations, repositories, and MergeGuard policies. The organization owner and admins manage people; all membership and role checks are performed by the API.

## Roles

| Organization role | View repositories and activity | Invite members | Change member roles or remove members | Manage repositories |
| ----------------- | ------------------------------ | -------------- | ------------------------------------- | ------------------- |
| `OWNER`           | Yes                            | Yes            | Yes, except the owner account         | Yes                 |
| `ADMIN`           | Yes                            | Yes            | Yes, except the owner account         | Yes                 |
| `MEMBER`          | Yes                            | No             | No                                    | No                  |

Only the owner can transfer or delete the organization. The owner cannot be removed or demoted through member management.

## Invite and accept

Open **Members** for an organization and submit a GitHub username. The recipient must have signed in to MergeGuard before an invitation can be created. Pending invitations can be revoked by an owner or admin. The recipient sees invitations on their dashboard and accepts or declines them there.

The server stores only the invitation token hash. The raw invitation token is bound to the recipient and is exposed only in that authenticated recipient’s inbox. Invitation creation, revocation, and acceptance use organization transactions and require MongoDB replica set support, as configured by the provided Compose setup.

## API

- `GET /organizations/:id/members` lists members and their roles.
- `PATCH /organizations/:id/members/:userId` changes a member to `ADMIN` or `MEMBER`.
- `DELETE /organizations/:id/members/:userId` removes a member.
- `GET|POST /organizations/:id/invitations` lists or creates invitations.
- `DELETE /organizations/:id/invitations/:invitationId` revokes a pending invitation.
- `GET /organizations/invitations/inbox` returns the current user’s pending invitations.
- `POST /organizations/invitations/respond` accepts; `POST /organizations/invitations/decline` declines.

The frontend hides management actions when the current role cannot use them. The backend independently checks membership and permission on every request.
