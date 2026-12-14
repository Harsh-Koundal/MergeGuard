import type { RequestHandler } from "express";
import ipaddr from "ipaddr.js";
import type { RatePolicy, rateLimitService } from "../services/rate-limit.service.js";

function clientAddress(ip: string | undefined) {
  if (!ip || !ipaddr.isValid(ip)) return "unknown";
  const address = ipaddr.process(ip);
  // Treat IPv4-mapped IPv6 consistently and group IPv6 privacy addresses by /64.
  return address.kind() === "ipv4"
    ? address.toString()
    : address.toByteArray().slice(0, 8).join(".");
}

export function rateLimitMiddleware(
  consume: ReturnType<typeof rateLimitService>,
  policy?: RatePolicy,
): RequestHandler {
  return async (req, res, next) => {
    if (req.method === "OPTIONS") return next();
    const scope = policy ?? (["GET", "HEAD"].includes(req.method) ? "api" : "sensitive");
    const result = await consume(scope, clientAddress(req.ip));
    res.set({
      "RateLimit-Limit": String(result.limit),
      "RateLimit-Remaining": String(result.remaining),
      "RateLimit-Reset": String(result.reset),
    });
    if (!result.allowed) {
      res.set("Retry-After", String(result.reset));
      res.status(429).json({ error: "rate_limited", retryAfter: result.reset });
      return;
    }
    next();
  };
}
