import { fileURLToPath } from "node:url";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import mongoose from "mongoose";
import type { Config } from "./config/env.js";
import { RedisConnection } from "./config/redis.js";
import { csrfProtection } from "./middleware/auth.js";
import { rateLimitMiddleware } from "./middleware/rate-limit.middleware.js";
import { errorHandler, logRequest } from "./middleware/http.js";
import { authRoutes } from "./routes/auth.js";
import { githubRoutes } from "./routes/github.js";
import { organizationRoutes } from "./routes/organizations.js";
import { githubWebhookRoutes } from "./routes/webhooks.js";
import { mergeRoutes } from "./routes/merges.js";
import { extensionRoutes } from "./routes/extension.js";
import { githubService } from "./services/github.js";
import { githubAppService } from "./services/github-app.js";
import { cacheService } from "./services/cache.service.js";
import { rateLimitService } from "./services/rate-limit.service.js";
import { sessionService } from "./services/sessions.js";
import { HttpError } from "./utils/errors.js";

export function createApp(
  config: Config,
  request = fetch,
  redis = new RedisConnection(config),
) {
  const app = express();
  const cache = cacheService(config, redis);
  const limits = rateLimitService(config, redis);
  const production = config.NODE_ENV === "production";
  app.disable("x-powered-by");
  if (production) app.set("trust proxy", "loopback");
  if (config.NODE_ENV !== "test") app.use(logRequest);
  app.use(
    helmet({
      strictTransportSecurity: production ? undefined : false,
      contentSecurityPolicy: {
        directives: {
          "img-src": [
            "'self'",
            "data:",
            "https://avatars.githubusercontent.com",
          ],
        },
      },
    }),
  );
  app.use((req, res, next) => {
    if (production && !req.secure) throw new HttpError(400, "https_required");
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use(
    cors({
      origin: [
        config.FRONTEND_URL,
        ...(config.CHROME_EXTENSION_ID
          ? [`chrome-extension://${config.CHROME_EXTENSION_ID}`]
          : []),
      ],
      credentials: true,
      methods: ["GET", "POST", "PATCH", "DELETE"],
      allowedHeaders: ["X-MergeGuard-CSRF", "Content-Type", "Authorization"],
      exposedHeaders: [
        "RateLimit-Limit",
        "RateLimit-Remaining",
        "RateLimit-Reset",
        "Retry-After",
      ],
    }),
  );
  app.use("/auth/github", rateLimitMiddleware(limits, "auth"));
  app.use("/auth/logout", rateLimitMiddleware(limits, "sensitive"));
  app.use(["/api", "/auth/me"], rateLimitMiddleware(limits));
  app.use(
    ["/github", "/organizations", "/repositories", "/extension"],
    rateLimitMiddleware(limits),
  );
  app.use(
    ["/github/installations/start", "/organizations", "/repositories"],
    rateLimitMiddleware(limits, "sensitive"),
  );
  app.use("/extension", rateLimitMiddleware(limits, "sensitive"));
  app.use("/webhooks", githubWebhookRoutes(config));
  app.use(
    csrfProtection(
      config.FRONTEND_URL,
      config.CHROME_EXTENSION_ID
        ? `chrome-extension://${config.CHROME_EXTENSION_ID}`
        : undefined,
    ),
  );
  app.use(express.json({ limit: "16kb" }));

  app.get("/health", async (_req, res) => {
    const connected = mongoose.connection.readyState === 1;
    const state = await redis.health();
    res.status(connected ? 200 : 503).json({
      status: !connected ? "unavailable" : state === "down" ? "degraded" : "ok",
      ...(state !== "disabled" && { redis: state }),
    });
  });
  app.get("/health/redis", async (_req, res) => {
    const status = await redis.health();
    res.status(status === "up" ? 200 : 503).json({ status });
  });
  app.use(
    "/auth",
    authRoutes(
      config,
      githubService(config, cache, request),
      sessionService(config, redis, cache),
    ),
  );
  const github = githubService(config, cache, request);
  const sessions = sessionService(config, redis, cache);
  const githubApp = githubAppService(config, request);
  app.use("/github", githubRoutes(config, sessions, github, githubApp));
  app.use("/repositories", mergeRoutes(config, sessions, github, githubApp));
  app.use("/extension", extensionRoutes(config, sessions, github, githubApp));
  app.use(
    "/organizations",
    organizationRoutes(config, sessions, github, cache),
  );

  if (production && config.FRONTEND_URL === config.BACKEND_URL) {
    const root = fileURLToPath(
      new URL("../../frontend/dist/", import.meta.url),
    );
    app.use(express.static(root));
    app.get(
      [
        "/login",
        "/dashboard",
        "/organizations",
        "/organizations/:organizationId/repositories",
        "/organizations/:organizationId/members",
        "/organizations/:organizationId/activity",
        "/repositories/:repositoryId",
      ],
      (_req, res) => res.sendFile("index.html", { root }),
    );
  }

  app.use((_req, _res, next) => next(new HttpError(404, "not_found")));
  app.use(errorHandler(config.FRONTEND_URL));
  return app;
}
