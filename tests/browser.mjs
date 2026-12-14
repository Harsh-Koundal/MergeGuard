import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import mongoose from "mongoose";
import { chromium } from "playwright-core";
import { createServer as createVite } from "vite";
import { createApp } from "../backend/dist/app.js";
import { parseConfig } from "../backend/dist/config/env.js";
import { RedisConnection } from "../backend/dist/config/redis.js";
import { connectDatabase } from "../backend/dist/database/mongo.js";

// Exercise browser redirects and cookie rules on separate origins with no real GitHub traffic.
const api = createServer();
let browser, web, mongo, redis;
try {
  const host = "127.0.0.1";
  api.listen(0, host);
  await once(api, "listening");
  const backend = "http://" + host + ":" + api.address().port;
  process.env.BACKEND_URL = backend;
  web = await createVite({ root: "frontend", server: { host, port: 0, strictPort: false } });
  await web.listen();
  const frontend = web.resolvedUrls.local[0].replace(/\/$/, "");
  mongo = await MongoMemoryServer.create();
  const config = parseConfig({
    NODE_ENV: "test",
    PORT: String(api.address().port),
    FRONTEND_URL: frontend,
    BACKEND_URL: backend,
    MONGODB_URI: mongo.getUri(),
    REDIS_URL: process.env.TEST_REDIS_URL,
    REDIS_PREFIX: "browser-" + randomBytes(8).toString("hex"),
    GITHUB_CLIENT_ID: "browser-test",
    GITHUB_CLIENT_SECRET: randomBytes(20).toString("hex"),
    GITHUB_CALLBACK_URL: backend + "/auth/github/callback",
    SESSION_SECRET: randomBytes(32).toString("hex"),
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  });
  await connectDatabase(config.MONGODB_URI);
  let revoked = false;
  const mockGitHub = async (url) => {
    if (url === "https://github.com/login/oauth/access_token") {
      return Response.json({ access_token: "browser-test-token", token_type: "bearer" });
    }
    assert.equal(url, "https://api.github.com/user");
    return Response.json(
      {
        id: 321,
        login: "octo",
        html_url: "https://github.com/octo",
        avatar_url: "https://avatars.githubusercontent.com/u/321",
      },
      { status: revoked ? 401 : 200 },
    );
  };
  redis = new RedisConnection(config);
  await redis.start();
  api.on("request", createApp(config, mockGitHub, redis));
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  if (config.REDIS_URL) assert.equal(await redis.health(), "up");
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("https://avatars.githubusercontent.com/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="16" fill="#7c649f"/><path d="M6 28Q16 12 26 28M16 8a5 5 0 1 0 .1 0" fill="#decffa"/></svg>',
    }),
  );
  // Intercept the second hop of a 302 before Chromium sends anything to GitHub.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "https://github.com/*" }] });
  cdp.on("Fetch.requestPaused", async ({ request, requestId }) => {
    const params = new URL(request.url).searchParams;
    const callback = new URL(config.GITHUB_CALLBACK_URL);
    callback.searchParams.set("code", "browser-code");
    callback.searchParams.set("state", params.get("state"));
    await cdp.send("Fetch.fulfillRequest", {
      requestId,
      responseCode: 200,
      responseHeaders: [{ name: "Content-Type", value: "text/html" }],
      body: Buffer.from('<a href="' + callback.href + '">Authorize</a>').toString("base64"),
    });
  });
  async function screenshot(name) {
    if (!process.env.SCREENSHOT_DIR) return;
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: process.env.SCREENSHOT_DIR + "/" + name + ".png",
      fullPage: true,
    });
  }
  async function signIn() {
    await page.getByRole("link", { name: "Login with GitHub" }).click();
    await page.getByText("Authorize", { exact: true }).click();
    await page.waitForURL(frontend + "/dashboard");
    await page.getByText("@octo").waitFor();
  }
  await page.goto(frontend + "/");
  await page.waitForURL(frontend + "/login");
  await page.getByText("Welcome back").waitFor();
  await screenshot("login");
  await page.setViewportSize({ width: 390, height: 844 });
  await screenshot("login-mobile");
  await page.getByRole("button", { name: "Sign-in help" }).click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await signIn();
  await screenshot("dashboard-mobile");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.reload();
  await page.getByText("@octo").waitFor();
  await screenshot("dashboard");
  assert.equal(await page.evaluate(() => document.cookie), "");
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  await page.getByRole("button", { name: "Log out" }).click();
  await page.waitForURL(frontend + "/login");
  await page.goto(frontend + "/dashboard");
  await page.getByText("Welcome back").waitFor();
  await signIn();
  revoked = true;
  await page.reload();
  await page.getByText(/Your session has ended/).waitFor();
  await screenshot("expired");
  assert.deepEqual(errors, []);
  console.log("Browser login, refresh, logout, protected navigation and revocation passed.");
} finally {
  await browser?.close();
  await web?.close();
  api.close();
  await redis?.close();
  await mongoose.disconnect();
  await mongo?.stop();
}
