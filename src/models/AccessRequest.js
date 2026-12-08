import mongoose from "mongoose";

const ref = (model) => ({
  type: mongoose.Schema.Types.ObjectId,
  ref: model,
  required: true,
});
const schema = new mongoose.Schema(
  {
    academyId: ref("Academy"),
    studentId: ref("User"),
    courseId: ref("Course"),
    requestedBy: ref("User"),
    reason: { type: String, required: true, maxlength: 1000 },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    reviewedAt: Date,
  },
  { timestamps: true },
);
schema.index(
  { academyId: 1, studentId: 1, courseId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "pending" },
  },
);
schema.index({ academyId: 1, status: 1, createdAt: -1 });

export const AccessRequest = mongoose.model("AccessRequest", schema);
