import mongoose from "mongoose";
import { config } from "./config";

export type DbMode = "atlas" | "memory";

let dbMode: DbMode = "memory";
let memoryServer: { stop: () => Promise<boolean> } | null = null;

export function getDbMode(): DbMode {
  return dbMode;
}

/**
 * Connect to MongoDB.
 * - If MONGODB_URI is set (e.g. MongoDB Atlas), use it.
 * - Otherwise fall back to mongodb-memory-server so the API runs anywhere
 *   (local demo, free-tier deploy) with zero database setup.
 */
export async function connectDb(): Promise<DbMode> {
  if (config.isProduction && !config.mongodbUri) {
    throw new Error("MONGODB_URI is required in production; in-memory fallback is disabled.");
  }
  if (config.mongodbUri) {
    await mongoose.connect(config.mongodbUri, { serverSelectionTimeoutMS: 10000 });
    dbMode = "atlas";
    console.log("[db] Connected to MongoDB via MONGODB_URI (Atlas/external).");
  } else {
    const { MongoMemoryServer } = await import("mongodb-memory-server");
    // Pin a known-good mongod version so fresh deploys download a binary
    // that matches modern Ubuntu images (override with MONGOMS_VERSION).
    const server = await MongoMemoryServer.create({
      binary: { version: process.env.MONGOMS_VERSION || "8.2.6" },
    });
    memoryServer = server;
    await mongoose.connect(server.getUri("carenova"), { serverSelectionTimeoutMS: 10000 });
    dbMode = "memory";
    console.log(
      "[db] MONGODB_URI not set — using in-memory MongoDB (mongodb-memory-server). Demo data will be auto-seeded."
    );
  }
  return dbMode;
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
  if (memoryServer) await memoryServer.stop();
}
