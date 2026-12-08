import mongoose from "mongoose";
import { publicJson } from "./plugins.js";

const onboardingSchema = new mongoose.Schema({
  planId: { type: mongoose.Schema.Types.ObjectId, ref: "Plan", required: true },
  planName: { type: String, required: true },
  annualPrice: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true },
  paymentInstructions: { type: String, default: "" },
  status: {
    type: String,
    enum: ["awaiting_payment", "pending_review", "needs_correction", "activating", "approved"],
    required: true,
  },
  reviewId: { type: String, required: true },
  submittedAt: Date,
  reviewedAt: Date,
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  reviewNote: String,
  receipt: {
    bucket: String,
    path: String,
    mime: String,
    sha256: String,
    reference: String,
  },
}, { _id: false });

const brandingSchema = new mongoose.Schema(
  {
    teacherDisplayName: { type: String, trim: true, default: "" },
    tagline: { type: String, trim: true, default: "" },
    description: { type: String, trim: true, default: "" },
    primaryColor: { type: String, trim: true, default: "#6D4AFF" },
    logoAssetId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Asset",
      default: null,
    },
    contactEmail: { type: String, trim: true, lowercase: true, default: "" },
    contactPhone: { type: String, trim: true, default: "" },
    bankInstructions: { type: String, trim: true, default: "" },
  },
  { _id: false },
);

const academySchema = new mongoose.Schema(
  {
    onboarding: { type: onboardingSchema, default: undefined },
    capacityLock: { token: String, until: Date },
    name: { type: String, required: true, trim: true, maxlength: 150 },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      unique: true,
    },
    applicationStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    rejectionReason: { type: String, trim: true, default: "" },
    suspended: { type: Boolean, default: false },
    suspensionReason: { type: String, trim: true, default: "" },
    branding: { type: brandingSchema, default: () => ({}) },
    subjects: { type: [String], default: [] },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
  },
  { timestamps: true, versionKey: false },
);

academySchema.plugin(publicJson);
academySchema.index({ applicationStatus: 1, suspended: 1 });
academySchema.index({ "onboarding.receipt.sha256": 1 }, {
  name: "academy_receipt_unique",
  unique: true,
  partialFilterExpression: { "onboarding.receipt.sha256": { $type: "string" } },
});

export const Academy =
  mongoose.models.Academy || mongoose.model("Academy", academySchema);
export default Academy;
