import mongoose from "mongoose";
import { publicJson } from "./plugins.js";

const paymentSubmissionSchema = new mongoose.Schema(
  {
    academyId: { type: mongoose.Schema.Types.ObjectId, ref: "Academy", required: true },
    enrollmentId: { type: mongoose.Schema.Types.ObjectId, ref: "Enrollment", required: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: "Course", required: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "LKR" },
    reference: { type: String, trim: true, default: "" },
    assetId: { type: mongoose.Schema.Types.ObjectId, ref: "Asset", default: null },
    status: {
      type: String,
      enum: ["submitted", "approved", "rejected"],
      default: "submitted",
    },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    reviewReason: { type: String, trim: true, default: "" },
  },
  { timestamps: true, versionKey: false }
);

paymentSubmissionSchema.plugin(publicJson);
paymentSubmissionSchema.index({ enrollmentId: 1, createdAt: -1 });
paymentSubmissionSchema.index({ academyId: 1, status: 1 });

export const PaymentSubmission =
  mongoose.models.PaymentSubmission ||
  mongoose.model("PaymentSubmission", paymentSubmissionSchema);
export default PaymentSubmission;
