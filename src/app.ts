import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import { config } from "./config";
import { getDbMode } from "./db";
import { notFound, errorHandler } from "./middleware/error";
import authRoutes from "./routes/auth";
import doctorRoutes from "./routes/doctors";
import slotRoutes from "./routes/slots";
import appointmentRoutes from "./routes/appointments";
import paymentRoutes from "./routes/payments";
import analyticsRoutes from "./routes/analytics";
import adminRoutes from "./routes/admin";
import aiRoutes from "./routes/ai";
import uploadRoutes from "./routes/upload";
import miscRoutes from "./routes/misc";

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1); // Render/Vercel proxy: correct req.ip + protocol
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (config.isProduction) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

// CORS: configured client + local dev ports, credentials enabled.
const allowedOrigins = new Set([
  config.clientUrl,
  "http://localhost:3000",
  "http://localhost:3100",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3100",
]);
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) return callback(null, true);
      // Only this project's Vercel production/preview deployments.
      if (/^https:\/\/carenova-client(-[a-z0-9-]+)?\.vercel\.app$/i.test(origin))
        return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
  })
);

// Upload route carries its own 8 MB JSON parser (base64 images), so it must
// be mounted before the global 1 MB parser below.
app.use("/api/upload", uploadRoutes);

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true })); // SSLCommerz callbacks post form data

app.get("/api/health", (_req, res) => {
  // Always 200 while process is up: Render health-check failure kills the
  // instance, turning a DB blip into a permanent 502. Report db state instead.
  const dbUp = mongoose.connection.readyState === 1;
  res.json({ status: dbUp ? "ok" : "starting", db: getDbMode(), dbUp });
});
// Fast, clear 503 while DB is still connecting (client auto-retries these)
// instead of mongoose buffering each query ~10s and looking "stuck".
app.use("/api", (req, res, next) => {
  if (mongoose.connection.readyState === 1) return next();
  return res.status(503).json({ message: "Server is waking up, please retry in a few seconds." });
});
app.get("/", (_req, res) => {
  res.json({ name: "CareNova API", status: "ok", health: "/api/health" });
});

app.use("/api/auth", authRoutes);
app.use("/api", doctorRoutes); // /api/doctors, /api/departments
app.use("/api/slots", slotRoutes);
app.use("/api/appointments", appointmentRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api", miscRoutes); // /api/wishlist, /api/support, /api/reviews

app.use(notFound);
app.use(errorHandler);

export default app;
