import type { ErrorRequestHandler, RequestHandler } from "express";
import { HttpError } from "../utils/errors.js";

function publicError(error: unknown) {
  if (error instanceof HttpError) return error;
  if (error && typeof error === "object" && "code" in error && error.code === 20) {
    return new HttpError(503, "transactions_unavailable");
  }
  if (error && typeof error === "object" && "type" in error) {
    if (error.type === "entity.parse.failed") return new HttpError(400, "invalid_json");
    if (error.type === "entity.too.large") return new HttpError(413, "payload_too_large");
  }
  return new HttpError(500, "internal_error");
}

export const logRequest: RequestHandler = (req, res, next) => {
  const start = performance.now();
  res.on("finish", () => {
    // Log only route templates. OAuth queries, request bodies and cookies are sensitive.
    console.info(
      JSON.stringify({
        method: req.method,
        route: req.route?.path ?? "unmatched",
        status: res.statusCode,
        durationMs: Math.round(performance.now() - start),
      }),
    );
  });
  next();
};

export function errorHandler(frontend: string): ErrorRequestHandler {
  return (error, req, res, next) => {
    if (res.headersSent) return next(error);
    const { status, code } = publicError(error);
    if (status >= 500) console.error("Request failed", code);
    const pathname = req.originalUrl.split("?", 1)[0];
    const authRedirect =
      (pathname === "/auth/github/callback" && req.route?.path === "/github/callback") ||
      (pathname === "/auth/github" && req.route?.path === "/github");
    const installationRedirect =
      pathname === "/github/installations/callback" && req.route?.path === "/installations/callback";
    if (authRedirect || installationRedirect) {
      return res.redirect(303, frontend + "/login?error=" + code);
    }
    res.status(status).json({ error: code });
  };
}
