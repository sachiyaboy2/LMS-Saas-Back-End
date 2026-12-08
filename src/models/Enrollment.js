import mongoose from "mongoose";
import { publicJson } from "./plugins.js";

const enrollmentSchema = new mongoose.Schema(
  {
    academyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Academy",
      required: true,
    },
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    courseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Course",
      required: true,
    },
    // Optional class restriction. Null means the student is not class-limited.
    classId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ClassBatch",
      default: null,
    },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected", "expired", "revoked"],
      default: "pending",
    },
    paymentStatus: {
      type: String,
      enum: ["none", "submitted", "approved", "rejected"],
      default: "none",
    },
    accessSource: {
      type: String,
      enum: ["free", "waiver", "standard"],
      default: "standard",
    },
    rejectionReason: { type: String, trim: true, default: "" },
    approvedAt: { type: Date, default: null },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true, versionKey: false },
);

enrollmentSchema.plugin(publicJson);
// One enrollment per student per course. Double clicks hit this index.
enrollmentSchema.index({ studentId: 1, courseId: 1 }, { unique: true });
enrollmentSchema.index({ academyId: 1, status: 1 });
enrollmentSchema.index({ academyId: 1, courseId: 1 });

export const Enrollment =
  mongoose.models.Enrollment || mongoose.model("Enrollment", enrollmentSchema);
export default Enrollment;
