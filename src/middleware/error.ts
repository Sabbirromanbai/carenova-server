import { Request, Response, NextFunction } from "express";

export function notFound(req: Request, res: Response) {
  res.status(404).json({ message: `Route not found: ${req.method} ${req.originalUrl}` });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: any, req: Request, res: Response, next: NextFunction) {
  console.error("[error]", err?.message || err);
  if (err?.name === "ValidationError") {
    const first = Object.values(err.errors || {})[0] as any;
    return res.status(400).json({ message: first?.message || "Validation failed." });
  }
  if (err?.code === 11000) {
    return res.status(409).json({ message: "Duplicate value: this record already exists." });
  }
  if (err?.name === "CastError") {
    return res.status(400).json({ message: "Invalid id format." });
  }
  const status = typeof err?.status === "number" ? err.status : 500;
  // Never leak internal error details on 5xx.
  res.status(status).json({
    message: status >= 500 ? "Internal server error." : err?.message || "Request failed.",
  });
}
