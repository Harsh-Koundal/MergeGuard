import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { backend, type Repository } from "../src/auth/api";
import { Repositories } from "../src/pages/Repositories";

const request = vi.fn<typeof fetch>();
const repository: Repository = {
  id: "0123456789abcdef01234567",
  githubRepositoryId: 5678,
  name: "example",
  fullName: "octo/example",
  ownerLogin: "octo",
  description: "Test repository",
  isPrivate: true,
  defaultBranch: "main",
  htmlUrl: "https://github.com/octo/example",
  installationId: 9001,
  organizationId: "abcdef0123456789abcdef01",
  connectionStatus: "connected",
  settings: {
    mergeGuardEnabled: false,
    protectedBranches: [],
    mergeUsers: [],
    reviewUsers: [],
    administrators: [],
    defaultMergePermission: "ALL_MEMBERS",
    auditLogging: true,
    requiredApprovals: 1,
    requiredChecks: [],
  },
};
let connected = false;

function open() {
  render(
    <MemoryRouter initialEntries={["/organizations/org-a/repositories?installation=9001"]}>
      <Routes>
        <Route path="/organizations/:organizationId/repositories" element={<Repositories />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  request.mockReset();
  connected = false;
  vi.stubGlobal("fetch", request);
  request.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/organizations/org-a") {
      return Response.json({ organization: { id: "org-a", name: "Demo", slug: "demo", role: "OWNER" } });
    }
    if (url.pathname === "/github/organizations/org-a/repositories") {
      if (init?.method === "POST") connected = true;
      return Response.json({ repositories: connected ? [repository] : [] });
    }
    if (url.pathname === "/github/installations") {
      return Response.json({
        installations: [{
          installationId: 9001,
          accountId: 987,
          accountLogin: "octo",
          accountType: "User",
          repositorySelection: "selected",
          status: "active",
        }],
      });
    }
    if (url.pathname === "/github/installations/9001/repositories") {
      return Response.json({
        repositories: [{
          githubRepositoryId: 5678,
          name: "example",
          fullName: "octo/example",
          description: "Test repository",
          isPrivate: true,
          defaultBranch: "main",
          htmlUrl: "https://github.com/octo/example",
          connected,
        }],
      });
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("lists accessible repositories and submits an explicit selection", async () => {
  open();
  expect(await screen.findByText("octo/example")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Connect" }));
  await waitFor(() => {
    expect(request).toHaveBeenCalledWith(
      `${backend}/github/organizations/org-a/repositories`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ installationId: 9001, githubRepositoryId: 5678 }),
      }),
    );
  });
  expect(await screen.findByText("Connected")).toBeTruthy();
});
