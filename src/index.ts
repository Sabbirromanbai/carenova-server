import app from "./app";
import { config } from "./config";
import { connectDb } from "./db";
import { seedIfEmpty } from "./seed/seed";

async function main() {
  await connectDb();
  await seedIfEmpty();
  app.listen(config.port, () => {
    console.log(`[server] CareNova API listening on http://localhost:${config.port}`);
    console.log(`[server] Health check: http://localhost:${config.port}/api/health`);
  });
}

main().catch((err) => {
  console.error("[server] Failed to start:", err?.message || err);
  process.exit(1);
});
