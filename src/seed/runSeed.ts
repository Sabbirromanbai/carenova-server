import mongoose from "mongoose";
import { connectDb, disconnectDb, getDbMode } from "../db";
import { seedAll } from "./seed";

/**
 * npm run seed — clears all CareNova collections and re-seeds demo data.
 * With MONGODB_URI set this seeds your real (Atlas) database.
 * Without it, an ephemeral in-memory DB is seeded and discarded on exit,
 * which is only useful as a smoke test (the server auto-seeds on boot).
 */
async function main() {
  // Destructive reseed guard: never wipe a production database by accident.
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DESTRUCTIVE_SEED !== "true") {
    throw new Error(
      "Refusing destructive seed in production. Set ALLOW_DESTRUCTIVE_SEED=true only if you really mean to wipe and reseed."
    );
  }
  await connectDb();
  const collections = await mongoose.connection.db!.collections();
  for (const c of collections) await c.deleteMany({});
  await seedAll();
  if (getDbMode() === "memory") {
    console.log(
      "[seed] Note: in-memory mode — this data lives only for this process. Set MONGODB_URI to seed a persistent database; the server auto-seeds demo data on boot either way."
    );
  }
  await disconnectDb();
  process.exit(0);
}

main().catch((err) => {
  console.error("[seed] Failed:", err?.message || err);
  process.exit(1);
});
