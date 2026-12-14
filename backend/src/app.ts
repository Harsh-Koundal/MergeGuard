import { fileURLToPath } from "node:url";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import mongoose from "mongoose";
import type { Config } from "./config/env.js";
import { csrfProtection } from "./middleware/auth.js";
import { errorHandler, logRequest } from "./middleware/http.js";
import { authRoutes } from "./routes/auth.js";
import { githubService } from "./services/github.js";
import { HttpError } from "./utils/errors.js";

export function createApp(config: Config, request = fetch) {
  const app = express();
  const production = config.NODE_ENV === "production";
  app.disable("x-powered-by");
  if (production) app.set("trust proxy", "loopback");
  if (config.NODE_ENV !== "test") app.use(logRequest);
  app.use(
    helmet({
      strictTransportSecurity: production ? undefined : false,
      contentSecurityPolicy: {
        directives: { "img-src": ["'self'", "data:", "https://avatars.githubusercontent.com"] },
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
      origin: [config.FRONTEND_URL],
      credentials: true,
      methods: ["GET", "POST"],
      allowedHeaders: ["X-MergeGuard-CSRF", "Content-Type"],
    }),
  );
  app.use(csrfProtection(config.FRONTEND_URL));
  app.use(express.json({ limit: "16kb" }));

  app.get("/health", (_req, res) => {
    const connected = mongoose.connection.readyState === 1;
    res.status(connected ? 200 : 503).json({ status: connected ? "ok" : "unavailable" });
  });
  app.use("/auth", authRoutes(config, githubService(config, request)));

  if (production && config.FRONTEND_URL === config.BACKEND_URL) {
    const root = fileURLToPath(new URL("../../frontend/dist/", import.meta.url));
    app.use(express.static(root));
    app.get(["/login", "/dashboard"], (_req, res) => res.sendFile("index.html", { root }));
  }

  app.use((_req, _res, next) => next(new HttpError(404, "not_found")));
  app.use(errorHandler(config.FRONTEND_URL));
  return app;
}
