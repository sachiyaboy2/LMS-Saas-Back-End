import mongoose from "mongoose";
import { publicJson } from "./plugins.js";

const auditEventSchema = new mongoose.Schema(
  {
    academyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Academy",
      default: null,
    },
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    actorRole: { type: String, default: "" },
    action: { type: String, required: true },
    entityType: { type: String, default: "" },
    entityId: { type: mongoose.Schema.Types.ObjectId, default: null },
    // Never passwords, identity numbers, receipt contents or session ids.
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },
    ip: { type: String, default: "" },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

auditEventSchema.plugin(publicJson);
auditEventSchema.index({ academyId: 1, createdAt: -1 });
auditEventSchema.index(
  { createdAt: -1 },
  { expireAfterSeconds: 90 * 24 * 60 * 60 },
);

export const AuditEvent =
  mongoose.models.AuditEvent || mongoose.model("AuditEvent", auditEventSchema);
export default AuditEvent;
