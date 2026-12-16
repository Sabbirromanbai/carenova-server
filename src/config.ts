import dotenv from "dotenv";

dotenv.config();

export const config = {
  port: Number(process.env.PORT || 5000),
  mongodbUri: process.env.MONGODB_URI || "",
  jwtSecret: process.env.JWT_SECRET || "carenova-dev-secret-change-me",
  clientUrl: (process.env.CLIENT_URL || "http://localhost:3000").replace(/\/$/, ""),
  sslcommerz: {
    storeId: process.env.SSLCOMMERZ_STORE_ID || "",
    storePassword: process.env.SSLCOMMERZ_STORE_PASSWORD || "",
    isLive: process.env.SSLCOMMERZ_IS_LIVE === "true",
  },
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
