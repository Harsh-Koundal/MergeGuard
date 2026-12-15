import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "../src/App";

const request = vi.fn<typeof fetch>();
const backend = import.meta.env.BACKEND_URL;
let sessionReplies: Array<Response | Promise<Response>> = [];
let logoutFails = false;
const user = {
  githubId: "123",
  username: "octo",
  profileUrl: "https://github.com/octo",
  avatarUrl: "https://avatars.githubusercontent.com/u/123",
};

function activeSession() {
  return Response.json({
    user,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
}
function unauthorized() {
  return Response.json({ error: "unauthorized" }, { status: 401 });
}
function open(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  request.mockReset();
  sessionReplies = [];
  logoutFails = false;
  request.mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === "/auth/me")
      return await (sessionReplies.shift() ?? activeSession());
    if (path === "/organizations")
      return Response.json({
        organizations: [],
        userId: "user-1",
        pendingCount: 0,
      });
    if (path === "/organizations/invitations/inbox")
      return Response.json({ invitations: [] });
    if (path === "/auth/logout") {
      if (logoutFails) throw new Error("offline");
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request: ${path} ${init?.method ?? "GET"}`);
  });
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("shows loading before deciding whether to render a protected route", async () => {
  const response = Promise.withResolvers<Response>();
  sessionReplies.push(response.promise);
  open("/dashboard");
  expect(screen.getByRole("status").textContent).toMatch(/Checking/);
  expect(screen.queryByText("Dashboard")).toBeNull();
  response.resolve(unauthorized());
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /sign in to view your dashboard/,
  );
  const login = screen.getByRole("link", { name: "Login with GitHub" });
  expect(login.getAttribute("href")).toBe(backend + "/auth/github");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(request).toHaveBeenCalledWith(
    backend + "/auth/me",
    expect.objectContaining({ credentials: "include" }),
  );
});

test("restores the dashboard on load and posts logout with credentials and CSRF protection", async () => {
  const browser = userEvent.setup();
  sessionReplies.push(activeSession());
  open("/login");
  await screen.findByText("@octo");
  expect(
    screen
      .getByRole("link", { name: /View GitHub profile/ })
      .getAttribute("href"),
  ).toBe(user.profileUrl);
  await browser.click(screen.getByRole("button", { name: "Log out" }));
  await screen.findByText("Login with GitHub");
  expect(screen.queryByText("@octo")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(request).toHaveBeenLastCalledWith(
    backend + "/auth/logout",
    expect.objectContaining({
      method: "POST",
      credentials: "include",
      headers: { "X-MergeGuard-CSRF": "1" },
    }),
  );
});

test("a failed logout is visible and preserves the option to retry", async () => {
  sessionReplies.push(activeSession());
  logoutFails = true;
  open("/");
  await userEvent.click(await screen.findByRole("button", { name: "Log out" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /Couldn’t log out/,
  );
  expect(screen.getByText("@octo")).toBeTruthy();
});

test("a failed session check hides the dashboard and offers a working retry", async () => {
  sessionReplies.push(new Response(null, { status: 502 }), activeSession());
  open("/dashboard");
  await screen.findByRole("alert");
  expect(screen.queryByText("Dashboard")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByText("@octo");
});

test("an expired session removes the dashboard when the window regains focus", async () => {
  sessionReplies.push(
    activeSession(),
    Response.json({ error: "authorization_expired" }, { status: 401 }),
  );
  open("/dashboard");
  await screen.findByText("@octo");
  window.dispatchEvent(new Event("focus"));
  await waitFor(() => expect(screen.queryByText("@octo")).toBeNull());
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /session has ended/,
  );
});

test.each([
  ["invalid_state", /expired or was already used/],
  ["access_denied", /canceled GitHub authorization/],
  ["untrusted-message", /Sign-in failed/],
])("uses safe messages for callback error %s", async (reason, message) => {
  sessionReplies.push(unauthorized());
  open("/login?error=" + reason);
  expect((await screen.findByRole("alert")).textContent).toMatch(message);
  expect(screen.queryByText(reason)).toBeNull();
});
