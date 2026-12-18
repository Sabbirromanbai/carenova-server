import app from "./app";
import { config } from "./config";
import { connectDb, disconnectDb } from "./db";
import { seedIfEmpty } from "./seed/seed";

// Listen FIRST so Render sees an open port + health endpoint immediately.
// Previously DB connect/seed ran before listen: if Atlas was slow/unreachable
// the process exited / never listened and Render returned 502 forever,
// which the client showed as "Server is unreachable" with stuck skeletons.
const server = app.listen(config.port, () => {
  console.log(`[server] CareNova API listening on port ${config.port}`);
});

async function connectWithRetry() {
  for (let attempt = 1; ; attempt++) {
    try {
      await connectDb();
      await seedIfEmpty();
      console.log("[server] Database ready.");
      return;
    } catch (err) {
      console.error(`[server] DB connect attempt ${attempt} failed:`, (err as Error)?.message || err);
      await new Promise((r) => setTimeout(r, Math.min(30000, attempt * 5000)));
    }
  }
}
void connectWithRetry();

let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  const force = setTimeout(() => process.exit(0), 10000);
  force.unref();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await disconnectDb().catch(() => undefined);
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
