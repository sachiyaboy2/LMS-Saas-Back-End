import mongoose from "mongoose";
import { publicJson } from "./plugins.js";

const renewalSchema = new mongoose.Schema(
  {
    startsAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    reference: { type: String, trim: true, default: "" },
    amount: { type: Number, default: 0 },
    recordedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    recordedAt: { type: Date, default: Date.now },
    idempotencyKey: { type: String, trim: true, default: null },
  },
  { _id: true },
);

const subscriptionSchema = new mongoose.Schema(
  {
    academyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Academy",
      required: true,
      unique: true,
    },
    planId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Plan",
      default: null,
    },
    planName: { type: String, trim: true, default: "Academy Annual" },
    annualPrice: { type: Number, default: 0 },
    currency: { type: String, default: "LKR" },
    startsAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    renewals: { type: [renewalSchema], default: [] },
  },
  { timestamps: true, versionKey: false },
);

subscriptionSchema.plugin(publicJson);
// Duplicate Idempotency-Key within one academy must never create a second renewal.
subscriptionSchema.index({ academyId: 1, "renewals.idempotencyKey": 1 });

export const Subscription =
  mongoose.models.Subscription ||
  mongoose.model("Subscription", subscriptionSchema);
export default Subscription;
