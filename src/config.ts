import dotenv from "dotenv";

dotenv.config();

const isProduction = process.env.NODE_ENV === "production";
if (isProduction) {
  const missing = ["MONGODB_URI", "JWT_SECRET", "CLIENT_URL"].filter(
    (k) => !process.env[k]?.trim()
  );
  if (missing.length > 0) {
    // Fail safely: never boot production on in-memory DB / known JWT secret.
    throw new Error(
      `Missing required production env vars: ${missing.join(", ")}. Refusing to start.`
    );
  }
}

export const config = {
  isProduction,
  serverUrl: (process.env.SERVER_URL || "").replace(/\/$/, ""),
  port: Number(process.env.PORT || 5000),
  mongodbUri: process.env.MONGODB_URI || "",
  jwtSecret: process.env.JWT_SECRET || "carenova-dev-secret-change-me",
  clientUrl: (process.env.CLIENT_URL || "http://localhost:3000").replace(/\/$/, ""),
  sslcommerz: {
    // Public SSLCommerz sandbox test store (docs: testbox) as fallback so
    // the assignment demo runs a real sandbox session without a merchant
    // account. Real credentials in env always override; never used live.
    storeId: process.env.SSLCOMMERZ_STORE_ID || "testbox",
    storePassword: process.env.SSLCOMMERZ_STORE_PASSWORD || "qwerty",
    isLive: process.env.SSLCOMMERZ_IS_LIVE === "true",
  },
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || "",
  stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY || "",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  // ImgBB image upload (profile photos). Empty => upload endpoint returns 503
  // and the client falls back to pasting an image URL.
  imgbbApiKey: process.env.IMGBB_API_KEY || "",
};

export const sslcommerzEnabled = Boolean(
  config.sslcommerz.storeId && config.sslcommerz.storePassword
);
export const stripeEnabled = Boolean(config.stripeSecretKey);
