import mongoose from "mongoose";
import { publicJson } from "./plugins.js";

const courseSchema = new mongoose.Schema(
  {
    academyId: { type: mongoose.Schema.Types.ObjectId, ref: "Academy", required: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    subject: { type: String, required: true, trim: true, maxlength: 100 },
    exam: { type: String, enum: ["AL", "OL"], required: true },
    examYear: { type: Number, required: true },
    description: { type: String, trim: true, default: "" },
    fee: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: "LKR" },
    coverTone: { type: String, trim: true, default: "violet" },
    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "draft",
    },
    deletionPending: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true, versionKey: false }
);

courseSchema.plugin(publicJson);
courseSchema.index({ academyId: 1, status: 1 });
courseSchema.index({ academyId: 1, exam: 1, examYear: 1, status: 1 });

export const Course = mongoose.models.Course || mongoose.model("Course", courseSchema);
export default Course;
