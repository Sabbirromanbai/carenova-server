import { Response } from "express";
import crypto from "crypto";

export function fail(res: Response, status: number, message: string): Response {
  return res.status(status).json({ message });
}

/** Password rule: >= 6 chars, >= 1 uppercase, >= 1 lowercase. */
export function validatePassword(password: unknown): string | null {
  if (typeof password === "string" && password.length > 128) {
    return "Password must be at most 128 characters long.";
  }
  if (typeof password !== "string" || password.length < 6) {
    return "Password must be at least 6 characters long.";
  }
  if (!/[A-Z]/.test(password)) {
    return "Password must contain at least one uppercase letter.";
  }
  if (!/[a-z]/.test(password)) {
    return "Password must contain at least one lowercase letter.";
  }
  return null;
}

export function isValidEmail(email: unknown): email is string {
  return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** Booking reference like CN-XXXXXX (uppercase alphanumerics). */
export function makeBookingRef(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) code += chars[bytes[i] % chars.length];
  return `CN-${code}`;
}

export function makeTransactionId(): string {
  return `CN-TXN-${Date.now()}-${crypto.randomBytes(12).toString("hex").toUpperCase()}`;
}

export function todayStr(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/** "HH:MM" -> minutes since midnight, or null if invalid. */
export function timeToMinutes(t: unknown): number | null {
  if (typeof t !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export function asyncHandler(
  fn: (req: any, res: Response, next: any) => Promise<unknown>
) {
  return (req: any, res: Response, next: any) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/** True only for a 24-hex ObjectId string (blocks operator-injection objects). */
export function isObjectIdString(v: unknown): v is string {
  return typeof v === "string" && /^[a-f\d]{24}$/i.test(v);
}

/** String query/body value or undefined (objects/arrays are rejected). */
export function strParam(v: unknown, max = 200): string | undefined {
  return typeof v === "string" && v.length <= max ? v : undefined;
}
