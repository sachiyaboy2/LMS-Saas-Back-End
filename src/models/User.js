import mongoose from "mongoose";
import { publicJson } from "./plugins.js";

const studentProfileSchema = new mongoose.Schema(
  {
    exam: { type: String, enum: ["AL", "OL"], default: "AL" },
    examYear: { type: Number, default: null },
    grade: { type: Number, min: 10, max: 13, default: null },
    school: { type: String, trim: true, default: "" },
    phone: { type: String, trim: true, default: "" },
    ageAtRegistration: { type: Number, default: null },
    // Private. Only the owner-teacher's single-student endpoint may read it.
    identityNumber: { type: String, trim: true, default: "", select: false },
    approvalStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
    rejectionReason: { type: String, trim: true, default: "" },
    allowedGrades: { type: [Number], default: [] },
    accessExpiresAt: { type: Date, default: null },
  },
  { _id: false },
);

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 150 },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    // Linked student records carry academy-specific access. Only the original
    // user record owns the sign-in credentials.
    studentAccountId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    deletionPending: { type: Boolean, default: false },
    capacityLock: { token: String, until: Date },
    passwordHash: { type: String, required() { return !this.studentAccountId; }, select: false },
    // Account-level phone. Students also keep studentProfile.phone.
    phone: { type: String, trim: true, default: "" },
    role: {
      type: String,
      enum: ["superadmin", "owner", "assistant", "student"],
      required: true,
    },
    academyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Academy",
      default: null,
    },
    status: {
      type: String,
      enum: ["active", "pending", "rejected", "disabled"],
      default: "active",
    },
    // Bumped to invalidate every existing session for this user.
    sessionVersion: { type: Number, default: 1 },
    removedAt: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    studentProfile: { type: studentProfileSchema, default: undefined },
  },
  { timestamps: true, versionKey: false },
);

userSchema.plugin(publicJson);
userSchema.index(
  { email: 1, studentAccountId: 1 },
  { name: "account_email_unique", unique: true, partialFilterExpression: { studentAccountId: null } },
);
userSchema.index(
  { studentAccountId: 1, academyId: 1 },
  { name: "student_academy_unique", unique: true, partialFilterExpression: { studentAccountId: { $type: "objectId" } } },
);
userSchema.index({ academyId: 1, status: 1 });
userSchema.index({ academyId: 1, role: 1 });

export const User = mongoose.models.User || mongoose.model("User", userSchema);
export default User;
