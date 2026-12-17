import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config";
import { User, IUser, Role } from "../models/User";
import { fail } from "../utils/helpers";

export interface AuthRequest extends Request {
  user?: IUser;
}

export function signToken(user: IUser): string {
  return jwt.sign(
    { sub: user._id.toString(), email: user.email, role: user.role, purpose: "auth" },
    config.jwtSecret,
    { expiresIn: "7d" }
  );
}

/**
 * Role-based token middleware (Technical Challenge 3).
 * - No / invalid Bearer token  -> 401
 * - Valid token, wrong role    -> 403
 * - Suspended account          -> 403
 */
export function requireAuth(...roles: Role[]) {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const header = req.headers.authorization || "";
      const token = header.startsWith("Bearer ") ? header.slice(7) : "";
      if (!token) return fail(res, 401, "Authentication required. Please log in.");

      let payload: { sub?: string; purpose?: string };
      try {
        payload = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"] }) as { sub?: string; purpose?: string };
      } catch {
        return fail(res, 401, "Invalid or expired token. Please log in again.");
      }
      // Tokens minted for another purpose (e.g. the short-lived Google
      // role-selection token) are never auth tokens. Legacy auth tokens
      // issued before the purpose claim existed have no purpose and pass.
      if (payload.purpose && payload.purpose !== "auth") {
        return fail(res, 401, "Invalid token. Please log in again.");
      }
      if (!payload.sub || !/^[a-f\d]{24}$/i.test(payload.sub)) {
        return fail(res, 401, "Invalid token payload.");
      }

      const user = await User.findById(payload.sub);
      if (!user) return fail(res, 401, "Account no longer exists.");
      if (user.status === "suspended") {
        return fail(res, 403, "Your account is suspended. Please contact support.");
      }
      if (roles.length > 0 && !roles.includes(user.role)) {
        return fail(res, 403, "You do not have permission to perform this action.");
      }
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}
