import type { RequestHandler } from "express";
import type { Config } from "../config/env.js";
import { ExtensionSession } from "../models/extension-session.js";
import { AuthSession } from "../models/session.js";
import { HttpError } from "../utils/errors.js";
import { digest } from "../utils/crypto.js";
import { requireSession } from "./auth.js";
import { identifyUser } from "./organization.js";
import type { SessionService } from "../services/sessions.js";
import type { GitHubService } from "../services/github.js";

declare global {
  namespace Express {
    interface Locals {
      extensionSessionId?: string;
      extensionSessionExpiresAt?: Date;
    }
  }
}

export function requireExtensionSession(config: Config): RequestHandler {
  return async (req, res, next) => {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(
      req.get("Authorization") ?? "",
    );
    if (!match) throw new HttpError(401, "extension_session_expired");
    const sessionId = digest(
      config.SESSION_SECRET,
      "extension-session:" + match[1],
    );
    const session = await ExtensionSession.findOne({
      _id: sessionId,
      expiresAt: { $gt: new Date() },
    })
      .select("userId parentSessionId expiresAt")
      .lean();
    if (!session) throw new HttpError(401, "extension_session_expired");
    const parent = await AuthSession.exists({
      _id: session.parentSessionId,
      expiresAt: { $gt: new Date() },
    });
    if (!parent) {
      await ExtensionSession.deleteOne({ _id: sessionId });
      throw new HttpError(401, "extension_session_expired");
    }
    res.locals.userId = session.userId.toString();
    res.locals.extensionSessionId = sessionId;
    res.locals.extensionSessionExpiresAt = session.expiresAt;
    next();
  };
}

export function requireMergeIdentity(
  config: Config,
  sessions: SessionService,
  github: GitHubService,
): RequestHandler {
  const cookieSession = requireSession(sessions, github);
  const extensionSession = requireExtensionSession(config);
  return (req, res, next) => {
    if (req.get("Authorization")?.startsWith("Bearer ")) {
      return extensionSession(req, res, next);
    }
    return cookieSession(req, res, (error?: unknown) => {
      if (error) return next(error);
      return identifyUser(req, res, next);
    });
  };
}
