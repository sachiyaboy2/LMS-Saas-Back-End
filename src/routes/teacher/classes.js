import { Router } from "express";
import { ClassBatch, Enrollment, Lesson } from "../../models/index.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import { classPatchSchema, idParam } from "../../utils/schemas.js";
import { notFound } from "../../utils/errors.js";
import { classView } from "../../services/serialize.js";
import { audit } from "../../services/audit.js";
import { academyMutation } from "../../services/planLimits.js";

const router = Router();

router.patch("/:id", validateParams(idParam), validateBody(classPatchSchema), async (req, res, next) => {
  try {
    const batch = await ClassBatch.findOne({
      _id: req.validatedParams.id,
      academyId: req.user.academyId,
    });
    if (!batch) throw notFound("CLASS_NOT_FOUND", "That class does not exist.");

    Object.assign(batch, req.body);
    await batch.save();

    res.json(classView(batch));
  } catch (error) {
    next(error);
  }
});

/** A deleted class's lesson recordings are preserved in drafts. */
router.delete("/:id", validateParams(idParam), academyMutation(async (req, res, next) => {
  try {
    const batch = await ClassBatch.findOne({
      _id: req.validatedParams.id,
      academyId: req.user.academyId,
    });
    if (!batch) throw notFound("CLASS_NOT_FOUND", "That class does not exist.");
    const filter = { classId: batch._id, academyId: req.user.academyId };
    await Enrollment.updateMany(
      { ...filter, status: "approved" },
      { $set: { status: "revoked", rejectionReason: "The assigned class was deleted. Contact your academy." } },
    );
    await Enrollment.updateMany(filter, { $set: { classId: null } });

    const unassigned = await Lesson.updateMany(
      { classId: batch._id, academyId: req.user.academyId },
      { $set: { classId: null, status: "draft" } }
    );

    await batch.deleteOne();

    await audit(req, {
      action: "class.deleted",
      entityType: "ClassBatch",
      entityId: batch._id,
      meta: { lessonsUnassigned: unassigned.modifiedCount || 0 },
    });

    res.json({ ok: true, id: String(batch._id), lessonsUnassigned: unassigned.modifiedCount || 0 });
  } catch (error) {
    next(error);
  }
}));

export default router;
