import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config/index.js";
import { connectDb, disconnectDb } from "./db.js";
import { createApp } from "./app.js";
import { createStorage } from "./services/storage.js";
const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

async function main() {
  if (!config.sessionSecret || config.sessionSecret.length < 32) {
    if (config.isProduction) throw new Error("Set SESSION_SECRET to at least 32 characters before starting production.");
    console.warn(
      "[config] WARNING: SESSION_SECRET is missing or shorter than 32 characters. " +
        "Set a long random value before deploying.",
    );
  }

  // Fails fast in production when Supabase is not configured.
  const storage = createStorage({ config, rootDir });

  await connectDb(config.mongoUri);
  console.log("[db] connected");

  const app = createApp({ config, storage });

  let stopping = false;
  const server = app.listen(config.port, () => {
    console.log(`[server] ZAVLEA V3 API on http://localhost:${config.port}`);
    console.log(
      `[server] health   : http://localhost:${config.port}/api/health`,
    );
    console.log(
      `[server] ready    : http://localhost:${config.port}/api/ready`,
    );
    console.log(`[server] storage  : ${storage.mode}`);
    console.log(`[server] origins  : ${config.appOrigins.join(", ")}`);
  });
  server.on("error", (error) => {
    console.error(`[startup] ${error.code || "LISTEN_FAILED"}: could not listen on port ${config.port}. ${error.message}`);
    process.exit(1);
  });

  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`[server] ${signal} received, shutting down`);
    server.close(async (error) => {
      try {
        await disconnectDb();
        process.exit(error ? 1 : 0);
      } catch (closeError) {
        console.error("[shutdown]", closeError.message);
        process.exit(1);
      }
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((error) => {
  // Stable code, no stack trace in any response; the console keeps the detail.
  console.error(
    `[startup] ${error.code || "STARTUP_FAILED"}: ${error.message}`,
  );
  process.exit(1);
});
