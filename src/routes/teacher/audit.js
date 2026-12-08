import { Router } from "express";
import { AuditEvent } from "../../models/index.js";
import { auditView } from "../../services/audit.js";

const router = Router();

/** GET /api/teacher/audit?limit= - latest 100 events for this academy. */
router.get("/", async (req, res, next) => {
  try {
    const requested = Number.parseInt(req.query.limit, 10);
    const limit = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), 100) : 100;

    const events = await AuditEvent.find({ academyId: req.user.academyId })
      .sort({ createdAt: -1 })
      .limit(limit);

    res.json(events.map(auditView));
  } catch (error) {
    next(error);
  }
});

export default router;
