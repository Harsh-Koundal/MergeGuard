import { parseCookie } from "cookie";
import type { CookieOptions, Request, Response } from "express";
import type { Config } from "../config/env.js";
import type { RedisConnection } from "../config/redis.js";
import type { CacheService } from "./cache.service.js";
import { LOGIN_SECONDS, temporaryState } from "./temporary-state.service.js";
import { AuthSession, LoginAttempt } from "../models/session.js";
import { challenge, decryptToken, digest, encryptToken, randomId } from "../utils/crypto.js";
import { randomValue } from "../validators/github.js";

const LOGIN_TTL = LOGIN_SECONDS * 1000;
const SESSION_TTL = 8 * 60 * 60_000;

export function sessionService(config: Config, redis: RedisConnection, cache: CacheService) {
  const temporary = temporaryState(config, redis);
  const secure = config.BACKEND_URL.startsWith("https://");
  const options: CookieOptions = { httpOnly: true, secure, sameSite: "lax", path: "/" };
  const prefix = secure ? "__Host-mg_" : "mg_";
  const sessionName = prefix + "session";
  const verifierName = prefix + "verifier";

  function cookie(req: Request, name: string) {
    return randomValue.safeParse(parseCookie(req.headers.cookie ?? "")[name]).data;
  }

  function sessionId(req: Request) {
    const id = cookie(req, sessionName);
    return id && digest(config.SESSION_SECRET, "session:" + id);
  }

  function attemptId(state: string, verifier: string) {
    return digest(config.SESSION_SECRET, "login:" + state + ":" + verifier);
  }

  async function invalidate(req: Request) {
    const id = sessionId(req);
    if (!id) return;
    await AuthSession.deleteOne({ _id: id });
    await cache.invalidateProfile(id);
  }

  async function destroy(req: Request, res: Response) {
    await invalidate(req);
    res.clearCookie(sessionName, options);
  }

  return {
    async begin(res: Response) {
      const verifier = randomId();
      let state = await temporary.issue("oauth", verifier);
      if (!state) {
        // A timed-out SET might still commit. Never issue the same nonce in two stores.
        state = randomId();
        await LoginAttempt.create({
          _id: attemptId(state, verifier),
          expiresAt: new Date(Date.now() + LOGIN_TTL),
        });
      }
      res.cookie(verifierName, verifier, { ...options, maxAge: LOGIN_TTL });
      return { state, codeChallenge: challenge(verifier) };
    },

    async consume(req: Request, res: Response, state: string) {
      const verifier = cookie(req, verifierName);
      if (!verifier) return;
      // A callback can win this atomic operation only once, even across processes.
      const attempt =
        (await temporary.consume("oauth", verifier, state)) ||
        (await LoginAttempt.findOneAndDelete({
          _id: attemptId(state, verifier),
          expiresAt: { $gt: new Date() },
        }));
      if (!attempt) return;
      res.clearCookie(verifierName, options);
      return verifier;
    },

    async create(req: Request, res: Response, githubId: string, token: string, expiresAt: number) {
      await invalidate(req);
      const id = randomId();
      const key = digest(config.SESSION_SECRET, "session:" + id);
      const expires = new Date(Math.min(Date.now() + SESSION_TTL, expiresAt));
      await AuthSession.create({
        _id: key,
        githubId,
        encryptedToken: encryptToken(token, config.TOKEN_ENCRYPTION_KEY, key + ":" + githubId),
        expiresAt: expires,
      });
      res.cookie(sessionName, id, { ...options, expires });
    },

    async read(req: Request) {
      const id = sessionId(req);
      if (!id) return;
      const session = await AuthSession.findOne({ _id: id, expiresAt: { $gt: new Date() } }).lean();
      if (!session) return;
      try {
        const token = decryptToken(
          session.encryptedToken,
          config.TOKEN_ENCRYPTION_KEY,
          id + ":" + session.githubId,
        );
        return { token, key: id, githubId: session.githubId, expiresAt: session.expiresAt };
      } catch {
        // Reject tampered ciphertext or sessions encrypted with a retired key.
        return;
      }
    },

    hasCookie(req: Request) {
      return Boolean(sessionId(req));
    },

    destroy,

    async logout(req: Request, res: Response) {
      await destroy(req, res);
      res.clearCookie(verifierName, options);
    },
  };
}

export type SessionService = ReturnType<typeof sessionService>;
