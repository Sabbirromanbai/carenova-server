import app from "./app";
import { config } from "./config";
import { connectDb, disconnectDb } from "./db";
import { seedIfEmpty } from "./seed/seed";

async function main() {
  await connectDb();
  await seedIfEmpty();
  const server = app.listen(config.port, () => {
    console.log(`[server] CareNova API listening on http://localhost:${config.port}`);
    console.log(`[server] Health check: http://localhost:${config.port}/api/health`);
  });

  // Graceful shutdown so the in-memory MongoDB temp files are cleaned up.
  const shutdown = async () => {
    server.close();
    await disconnectDb().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err) => {
  console.error("[server] Failed to start:", err?.message || err);
  process.exit(1);
});
