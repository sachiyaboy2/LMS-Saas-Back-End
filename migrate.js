/**
 * npm run migrate
 *
 * Versioned, idempotent migrations. Applied versions are recorded in the
 * `migrations` collection, so running this twice is safe.
 *
 * Add a new migration by appending to MIGRATIONS with the next number.
 * Never edit an applied migration: add a new one instead.
 *
 *   001  ensure indexes declared by the models exist
 *   002  backfill User.phone from studentProfile.phone for older records
 *   003  ensure the platform settings singleton and a default plan exist
 *   004  keep login emails unique while allowing multiple student memberships
 *   005  index academy subscription receipts
 */
import mongoose from "mongoose";
import { config } from "./src/config/index.js";
import { connectDb, disconnectDb } from "./src/db.js";
import * as models from "./src/models/index.js";
import { Plan, getSettings } from "./src/models/index.js";

const MIGRATIONS = [
  {
    version: 1,
    name: "ensure-model-indexes",
    async up() {
      for (const value of Object.values(models)) {
        if (typeof value?.createIndexes === "function") {
          await value.createIndexes();
        }
      }
    },
  },
  {
    version: 2,
    name: "backfill-user-phone",
    async up() {
      const users = await models.User.find({
        role: "student",
        $or: [{ phone: "" }, { phone: { $exists: false } }],
      });
      for (const user of users) {
        const phone = user.studentProfile?.phone || "";
        if (phone) {
          await models.User.updateOne({ _id: user._id }, { $set: { phone } });
        }
      }
    },
  },
  {
    version: 3,
    name: "ensure-settings-and-default-plan",
    async up() {
      await getSettings();
      const existing = await Plan.findOne({ name: "Academy Annual" });
      if (!existing) {
        await Plan.create({
          name: "Academy Annual",
          annualPrice: 24000,
          currency: "LKR",
          features: ["Unlimited students", "Unlimited courses", "Payment tracking"],
          active: true,
        });
      }
    },
  },
  {
    version: 4,
    name: "student-academy-memberships",
    async up() {
      await models.User.createIndexes();
      const indexes = await models.User.collection.indexes();
      const legacy = indexes.find(({ key, unique }) =>
        unique && key.email === 1 && Object.keys(key).length === 1,
      );
      if (legacy) await models.User.collection.dropIndex(legacy.name);
    },
  },
  {
    version: 5,
    name: "academy-subscription-receipts",
    async up() {
      await models.Academy.createIndexes();
    },
  },
];

const migrationSchema = new mongoose.Schema(
  {
    version: { type: Number, required: true, unique: true },
    name: { type: String, required: true },
    appliedAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

async function main() {
  await connectDb(config.mongoUri);
  const Migration =
    mongoose.models.Migration || mongoose.model("Migration", migrationSchema);

  const applied = new Set((await Migration.find({})).map((row) => row.version));
  let ran = 0;

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) {
      console.log(`[migrate] skip ${String(migration.version).padStart(3, "0")} ${migration.name}`);
      continue;
    }
    await migration.up();
    await Migration.create({ version: migration.version, name: migration.name });
    console.log(`[migrate] applied ${String(migration.version).padStart(3, "0")} ${migration.name}`);
    ran += 1;
  }

  console.log(`[migrate] done. ${ran} applied, ${MIGRATIONS.length - ran} already up to date.`);
  await disconnectDb();
}

main().catch(async (error) => {
  console.error(`[migrate] failed: ${error.message}`);
  await disconnectDb().catch(() => {});
  process.exit(1);
});
