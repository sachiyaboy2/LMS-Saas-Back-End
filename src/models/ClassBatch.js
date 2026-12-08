import mongoose from "mongoose";
import { publicJson } from "./plugins.js";

const classBatchSchema = new mongoose.Schema(
  {
    academyId: { type: mongoose.Schema.Types.ObjectId, ref: "Academy", required: true },
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: "Course", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 150 },
    description: { type: String, trim: true, default: "" },
    scheduleText: { type: String, trim: true, default: "" },
    timezone: { type: String, default: "Asia/Colombo" },
    status: { type: String, enum: ["active", "archived"], default: "active" },
  },
  { timestamps: true, versionKey: false }
);

classBatchSchema.plugin(publicJson);
classBatchSchema.index({ academyId: 1, courseId: 1 });

export const ClassBatch =
  mongoose.models.ClassBatch || mongoose.model("ClassBatch", classBatchSchema);
export default ClassBatch;
