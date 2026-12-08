import mongoose from "mongoose";
import { publicJson } from "./plugins.js";

const planSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    annualPrice: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "LKR" },
    features: { type: [String], default: [] },
    maxStudents: { type: Number, min: 0 },
    maxCourses: { type: Number, min: 0 },
    maxAssistants: { type: Number, min: 0 },
    active: { type: Boolean, default: true },
  },
  { timestamps: true, versionKey: false },
);

planSchema.plugin(publicJson);

export const Plan = mongoose.models.Plan || mongoose.model("Plan", planSchema);
export default Plan;
