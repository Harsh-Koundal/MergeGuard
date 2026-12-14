import { Router } from "express";
import type { Config } from "../config/env.js";
import { authController } from "../controllers/auth.js";
import { requireSession } from "../middleware/auth.js";
import type { GitHubService } from "../services/github.js";
import { sessionService } from "../services/sessions.js";

export function authRoutes(config: Config, github: GitHubService) {
  const router = Router();
  const sessions = sessionService(config);
  const controller = authController(config.FRONTEND_URL, sessions, github);

  router.get("/github", controller.login);
  router.get("/github/callback", controller.callback);
  router.get("/me", requireSession(sessions, github), controller.me);
  // Logout should work even while GitHub is unavailable or access was revoked.
  router.post("/logout", controller.logout);
  return router;
}
