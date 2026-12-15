import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { OrganizationActivity } from "../src/pages/OrganizationActivity";
import { OrganizationMembers } from "../src/pages/OrganizationMembers";
import { backend } from "../src/auth/api";

const request = vi.fn<typeof fetch>();
const organization = {
  id: "org-1",
  name: "Demo Org",
  slug: "demo-org",
  role: "OWNER" as const,
};
const members = [
  { userId: "user-owner", username: "octo", role: "OWNER" as const },
  { userId: "user-member", username: "contributor", role: "MEMBER" as const },
];
const pending = {
  id: "invite-1",
  recipient: members[1],
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
};

function openMembers() {
  render(
    <MemoryRouter initialEntries={["/organizations/org-1/members"]}>
      <Routes>
        <Route
          path="/organizations/:organizationId/members"
          element={<OrganizationMembers />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

function openActivity() {
  render(
    <MemoryRouter initialEntries={["/organizations/org-1/activity"]}>
      <Routes>
        <Route
          path="/organizations/:organizationId/activity"
          element={<OrganizationActivity />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  request.mockReset();
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("organization admins can invite a GitHub user through the backend API", async () => {
  let invites = [pending];
  request.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/organizations/org-1")
      return Response.json({ organization });
    if (url.pathname === "/organizations/org-1/members")
      return Response.json({ members, currentUserId: "user-owner" });
    if (
      url.pathname === "/organizations/org-1/invitations" &&
      init?.method === "POST"
    ) {
      expect(JSON.parse(String(init.body))).toEqual({ username: "new-person" });
      invites = [
        {
          ...pending,
          id: "invite-2",
          recipient: { ...members[1]!, username: "new-person" },
        },
      ];
      return Response.json({ invitation: invites[0] }, { status: 201 });
    }
    if (url.pathname === "/organizations/org-1/invitations")
      return Response.json({ invitations: invites });
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
  const browser = userEvent.setup();
  openMembers();
  expect((await screen.findAllByText("@contributor")).length).toBeGreaterThan(
    0,
  );
  await browser.type(
    screen.getByLabelText("Invite a GitHub username"),
    "new-person",
  );
  await browser.click(screen.getByRole("button", { name: "Send invite" }));
  expect(await screen.findByText("@new-person")).toBeTruthy();
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      backend + "/organizations/org-1/invitations",
      expect.objectContaining({
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-MergeGuard-CSRF": "1",
        },
      }),
    ),
  );
});

test("activity screen shows pull request state and auditable merge decisions", async () => {
  request.mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path === "/organizations/org-1") return Response.json({ organization });
    if (path === "/organizations/org-1/pull-requests")
      return Response.json({
        pullRequests: [
          {
            number: 27,
            authorGithubId: "987",
            authorLogin: "contributor",
            sourceBranch: "feature",
            targetBranch: "main",
            state: "open",
            merged: false,
            draft: false,
            headSha: "abc123",
            htmlUrl: "https://github.com/octo/project/pull/27",
            githubUpdatedAt: new Date().toISOString(),
            repository: {
              _id: "repo-1",
              fullName: "octo/project",
              htmlUrl: "https://github.com/octo/project",
            },
          },
        ],
      });
    if (path === "/organizations/org-1/audit-logs")
      return Response.json({
        auditLogs: [
          {
            id: "audit-1",
            action: "MERGE_REQUEST",
            requestingUser: {
              userId: "user-owner",
              username: "octo",
              role: "OWNER",
            },
            repositoryId: "repo-1",
            repositoryName: "octo/project",
            pullRequestNumber: 27,
            authorization: "DENIED",
            denialReason: "merge_permission_required",
            mergeResult: "NOT_ATTEMPTED",
            failureReason: null,
            mergedSha: null,
            createdAt: new Date().toISOString(),
          },
        ],
      });
    throw new Error(`Unexpected request: ${path}`);
  });
  openActivity();
  expect(
    await screen.findByRole("link", { name: "octo/project #27" }),
  ).toBeTruthy();
  expect(screen.getByText("feature")).toBeTruthy();
  expect(screen.getByText("Merge denied")).toBeTruthy();
  expect(screen.getByText("merge permission required")).toBeTruthy();
});
