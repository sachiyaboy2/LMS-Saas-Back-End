import { AuditEvent } from "../models/index.js";

/**
 * Record a sensitive change. Never throws into the request flow: a failed
 * audit write must not roll back the action it describes.
 * meta must not contain passwords, identity numbers, receipt content or session ids.
 */
export async function audit(
  req,
  { action, entityType, entityId, academyId, meta = {} },
) {
  try {
    await AuditEvent.create({
      academyId: academyId ?? req?.user?.academyId ?? null,
      actorId: req?.user?._id ?? null,
      actorRole: req?.user?.role ?? "",
      action,
      entityType: entityType || "",
      entityId: entityId || null,
      meta,
      // Do not collect IP addresses in the activity log.
    });
  } catch (error) {
    console.error("[audit] could not record event:", error.message);
  }
}

export function auditView(event) {
  return {
    id: String(event._id),
    academyId: event.academyId ? String(event.academyId) : null,
    actorId: event.actorId ? String(event.actorId) : null,
    actorRole: event.actorRole,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId ? String(event.entityId) : null,
    meta: event.meta || {},
    createdAt: event.createdAt ? event.createdAt.toISOString() : null,
  };
}

export default { audit, auditView };
