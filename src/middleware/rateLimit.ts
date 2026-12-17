import { Request, Response, NextFunction } from "express";
import { fail } from "../utils/helpers";

/**
 * Tiny in-memory fixed-window rate limiter (no extra dependency).
 * Keyed by req.ip (trust proxy is set in app.ts) + optional body email.
 */
export function rateLimit(opts: {
  windowMs: number;
  max: number;
  keyByEmail?: boolean;
  message?: string;
}) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (hits.size > 10000) {
      for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    }
    const email =
      opts.keyByEmail && typeof req.body?.email === "string"
        ? req.body.email.toLowerCase()
        : "";
    const key = `${req.ip || "unknown"}|${email}`;
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + opts.windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > opts.max) {
      res.setHeader("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
      return fail(
        res,
        429,
        opts.message || "Too many requests. Please wait a little and try again."
      );
    }
    return next();
  };
}
