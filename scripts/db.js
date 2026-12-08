/**
 * npm run db
 *
 * Development helper: a real MongoDB (mongodb-memory-server) on port 27017 with
 * a PERSISTENT data directory at server/.data/db, so data survives restarts.
 * This is a development database only.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoMemoryServer } from "mongodb-memory-server";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbPath = path.join(rootDir, ".data", "db");

async function main() {
  await fs.mkdir(dbPath, { recursive: true });

  console.log("[db] starting a development MongoDB on port 27017");
  console.log(`[db] data directory: ${dbPath}`);

  let mongod;
  try {
    mongod = await MongoMemoryServer.create({
      instance: {
        port: 27017,
        dbPath,
        storageEngine: "wiredTiger",
      },
    });
  } catch (error) {
    console.error("");
    console.error("[db] FAILED to start the development database.");
    console.error(`[db] reason: ${error.message}`);
    console.error("[db] If port 27017 is already in use, stop the other MongoDB first.");
    console.error("[db] You can also point MONGODB_URI at an existing MongoDB or Atlas.");
    console.error("");
    process.exit(1);
  }

  console.log(`[db] ready: ${mongod.getUri()}`);
  console.log("[db] use MONGODB_URI=mongodb://127.0.0.1:27017/zavlea_v3");
  console.log("[db] press Ctrl+C to stop");

  const stop = async () => {
    console.log("\n[db] stopping (data is kept on disk)");
    await mongod.stop({ doCleanup: false, force: false });
    process.exit(0);
  };

  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((error) => {
  console.error(`[db] ${error.message}`);
  process.exit(1);
});
