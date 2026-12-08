import mongoose from "mongoose";
import { publicJson } from "./plugins.js";

const videoSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    type: { type: String, enum: ["youtube", "zoom"], required: true },
    url: { type: String, required: true, trim: true },
    description: { type: String, trim: true, default: "" },
    liveAt: { type: Date, default: null },
    sortOrder: { type: Number, default: 0 },
  },
  { _id: true },
);

const lessonSchema = new mongoose.Schema(
  {
    academyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Academy",
      required: true,
    },
    courseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Course",
      required: true,
      index: true,
    },
    classId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ClassBatch",
      default: null,
    },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, default: "" },
    grade: { type: Number, required: true, min: 10, max: 13 },
    sharedExamYears: { type: [Number], default: [] },
    topic: { type: String, trim: true, maxlength: 100, default: "" },
    term: { type: Number, required: true, min: 1, max: 3 },
    category: {
      type: String,
      enum: ["theory", "revision", "paper", "practical"],
      required: true,
    },
    sortOrder: { type: Number, default: 0 },
    status: { type: String, enum: ["draft", "published"], default: "draft" },
    publishAt: { type: Date, default: null },
    videos: { type: [videoSchema], default: [] },
  },
  { timestamps: true, versionKey: false },
);

lessonSchema.plugin(publicJson);
lessonSchema.index({ academyId: 1, courseId: 1, sortOrder: 1 });
lessonSchema.index({ academyId: 1, grade: 1, status: 1 });
lessonSchema.index({ academyId: 1, sharedExamYears: 1, status: 1 });

export const Lesson =
  mongoose.models.Lesson || mongoose.model("Lesson", lessonSchema);
export default Lesson;
