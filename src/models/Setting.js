import mongoose from "mongoose";
import { publicJson } from "./plugins.js";

const settingSchema = new mongoose.Schema(
  {
    // Singleton: only one settings document exists.
    key: { type: String, default: "platform", unique: true },
    platformName: { type: String, trim: true, default: "ZAVLEA" },
    supportEmail: { type: String, trim: true, default: "support@zavlea.local" },
    supportWhatsApp: { type: String, trim: true, default: "" },
    defaultCurrency: { type: String, default: "LKR" },
    examYearMin: { type: Number, default: 2024 },
    examYearMax: { type: Number, default: 2035 },
    retentionNote: { type: String, trim: true, default: "" },
    subscriptionPaymentInstructions: { type: String, trim: true, default: "" },
  },
  { timestamps: true, versionKey: false }
);

settingSchema.plugin(publicJson);

export const Setting = mongoose.models.Setting || mongoose.model("Setting", settingSchema);

export async function getSettings() {
  const existing = await Setting.findOne({ key: "platform" });
  if (existing) return existing;
  return Setting.findOneAndUpdate(
    { key: "platform" }, { $setOnInsert: { key: "platform" } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
}

export default Setting;
