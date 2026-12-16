import express, { Router, Request, Response, NextFunction } from "express";
import { config } from "../config";
import { fail } from "../utils/helpers";

/**
 * Image upload via ImgBB (https://api.imgbb.com/1/upload).
 *
 * POST /api/upload/image   { image: "<base64 or data URL>", name?: string }
 *   -> 200 { url, displayUrl, deleteUrl, thumbUrl }
 *   -> 503 when IMGBB_API_KEY is not configured (client falls back to URL paste)
 *
 * The endpoint is intentionally unauthenticated: the register page uploads a
 * profile photo before the user has a token. Abuse is bounded by strict
 * type/size validation and a per-IP rate limit. The API key never leaves
 * the server.
 */

const router = Router();

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB decoded
const RATE_LIMIT = 20; // uploads per IP per window
const RATE_WINDOW_MS = 15 * 60 * 1000;

const hits = new Map<string, number[]>();

function clientIp(req: Request): string {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) return fwd.split(",")[0].trim();
  return req.ip || req.socket.remoteAddress || "unknown";
}

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_LIMIT) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) {
    // Opportunistic cleanup so the map cannot grow unbounded.
    for (const [k, v] of hits) {
      if (!v.some((t) => now - t < RATE_WINDOW_MS)) hits.delete(k);
    }
  }
  return false;
}

type ImageKind = "jpg" | "png" | "webp" | "gif";

/** Detect the real image type from magic bytes — never trust the client label. */
function detectKind(buf: Buffer): ImageKind | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) return "png";
  if (
    buf.length >= 12 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) return "webp";
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.toString("ascii", 0, 6))) return "gif";
  return null;
}

async function uploadImage(req: Request, res: Response): Promise<Response> {
  if (!config.imgbbApiKey) {
    return fail(
      res,
      503,
      "Image upload is not configured yet (IMGBB_API_KEY missing). Paste an image URL instead."
    );
  }
  if (rateLimited(clientIp(req))) {
    return fail(res, 429, "Too many image uploads. Please wait a few minutes and try again.");
  }

  const raw = (req.body as { image?: unknown; name?: unknown } | undefined)?.image;
  if (typeof raw !== "string" || !raw.trim()) {
    return fail(res, 400, "No image provided. Send { image: \"<base64>\" }.");
  }

  // Accept a full data URL ("data:image/png;base64,....") or bare base64.
  const base64 = raw.trim().replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "").replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    return fail(res, 400, "Image data is not valid base64.");
  }

  let buf: Buffer;
  try {
    buf = Buffer.from(base64, "base64");
  } catch {
    return fail(res, 400, "Image data could not be decoded.");
  }
  if (buf.length === 0) return fail(res, 400, "Image data is empty.");
  if (buf.length > MAX_BYTES) {
    return fail(res, 413, "Image is too large. Maximum size is 5 MB.");
  }
  const kind = detectKind(buf);
  if (!kind) {
    return fail(res, 400, "Unsupported image type. Please upload a JPG, PNG, WebP or GIF image.");
  }

  const rawName = (req.body as { name?: unknown }).name;
  const name =
    typeof rawName === "string"
      ? rawName.replace(/\.[a-zA-Z0-9]+$/, "").replace(/[^a-zA-Z0-9-_ ]/g, "").trim().slice(0, 80)
      : "";

  const form = new URLSearchParams();
  form.set("image", base64);
  if (name) form.set("name", name);

  let resp: globalThis.Response;
  try {
    resp = await fetch(
      `https://api.imgbb.com/1/upload?key=${encodeURIComponent(config.imgbbApiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
        signal: AbortSignal.timeout(30_000),
      }
    );
  } catch {
    return fail(res, 502, "Image host is unreachable right now. Please try again, or paste an image URL instead.");
  }

  const data = (await resp.json().catch(() => null)) as
    | { success?: boolean; data?: { url?: string; display_url?: string; delete_url?: string; thumb?: { url?: string } } }
    | null;

  if (!resp.ok || !data?.success || !data.data?.url) {
    return fail(res, 502, "Image upload failed at the image host. Please try again, or paste an image URL instead.");
  }

  return res.json({
    url: data.data.url,
    displayUrl: data.data.display_url || data.data.url,
    deleteUrl: data.data.delete_url || null,
    thumbUrl: data.data.thumb?.url || null,
  });
}

// Route-level JSON parser with a larger limit (5 MB image ≈ 6.7 MB base64).
// This router is mounted before the global 1 MB parser in app.ts.
router.post(
  "/image",
  express.json({ limit: "8mb" }),
  (req: Request, res: Response, next: NextFunction) => {
    uploadImage(req, res).catch(next);
  }
);

// Clean error for oversized / malformed JSON bodies on this router.
router.use((err: { type?: string; status?: number }, _req: Request, res: Response, next: NextFunction) => {
  if (err?.type === "entity.too.large") {
    return fail(res, 413, "Image is too large. Maximum size is 5 MB.");
  }
  if (err?.type === "entity.parse.failed") {
    return fail(res, 400, "Request body is not valid JSON.");
  }
  return next(err);
});

export default router;
