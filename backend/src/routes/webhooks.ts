import { Router } from "express";
import express from "express";
import type { Config } from "../config/env.js";
import { githubWebhookService } from "../services/github-webhooks.js";

export function githubWebhookRoutes(config: Config) {
  const router = Router();
  const webhooks = githubWebhookService(config);
  router.post(
    "/github",
    express.raw({ type: "application/json", limit: "1mb", inflate: false }),
    async (req, res) => {
      const outcome = await webhooks.receive(
        {
          delivery: req.get("X-GitHub-Delivery"),
          event: req.get("X-GitHub-Event"),
          signature: req.get("X-Hub-Signature-256"),
        },
        Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
      );
      res.status(202).json({ status: outcome });
    },
  );
  return router;
}
