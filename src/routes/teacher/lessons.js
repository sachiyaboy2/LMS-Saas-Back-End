import { Router } from "express";
import { ClassBatch, Lesson } from "../../models/index.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import {
  lessonPatchSchema,
  videosPutSchema,
  lessonReorderSchema,
  idParam,
} from "../../utils/schemas.js";
import { badRequest, notFound } from "../../utils/errors.js";
import { lessonTeacherView } from "../../services/serialize.js";
import { applyVideoReplace } from "../../services/videos.js";
import { audit } from "../../services/audit.js";

const router = Router();

async function findLesson(req, id) {
  const lesson = await Lesson.findOne({ _id: id, academyId: req.user.academyId });
  if (!lesson) throw notFound("LESSON_NOT_FOUND", "That lesson does not exist.");
  return lesson;
}

/**
 * PATCH /api/teacher/lessons/reorder
 * Declared before "/:id" so "reorder" is never read as an id.
 */
router.patch("/reorder", validateBody(lessonReorderSchema), async (req, res, next) => {
  try {
    const { courseId, ids } = req.body;

    const lessons = await Lesson.find({
      _id: { $in: ids },
      courseId,
      academyId: req.user.academyId,
    }).select("_id");

    if (lessons.length !== ids.length) {
      throw badRequest("LESSON_SET_MISMATCH", "Every id must be a lesson of that course.", {
        ids: "Every id must be a lesson of that course.",
      });
    }

    await Promise.all(
      ids.map((id, index) =>
        Lesson.updateOne({ _id: id, academyId: req.user.academyId }, { $set: { sortOrder: index } })
      )
    );

    const updated = await Lesson.find({ courseId, academyId: req.user.academyId }).sort({
      sortOrder: 1,
    });
    res.json(updated.map(lessonTeacherView));
  } catch (error) {
    next(error);
  }
});

router.patch("/:id", validateParams(idParam), validateBody(lessonPatchSchema), async (req, res, next) => {
  try {
    const lesson = await findLesson(req, req.validatedParams.id);
    const { classId, publishAt, ...rest } = req.body;

    if (classId) {
      const batch = await ClassBatch.findOne({
        _id: classId,
        courseId: lesson.courseId,
        academyId: req.user.academyId,
      });
      if (!batch) throw notFound("CLASS_NOT_FOUND", "That class does not belong to this course.");
    }

    Object.assign(lesson, rest);
    if (classId !== undefined) lesson.classId = classId || null;
    if (publishAt !== undefined) lesson.publishAt = publishAt ? new Date(publishAt) : null;

    await lesson.save();

    if (req.body.status) {
      await audit(req, {
        action: `lesson.${req.body.status}`,
        entityType: "Lesson",
        entityId: lesson._id,
        meta: { grade: lesson.grade },
      });
    }

    res.json(lessonTeacherView(lesson));
  } catch (error) {
    next(error);
  }
});

router.delete("/:id", validateParams(idParam), async (req, res, next) => {
  try {
    const lesson = await findLesson(req, req.validatedParams.id);
    await lesson.deleteOne();

    await audit(req, {
      action: "lesson.deleted",
      entityType: "Lesson",
      entityId: lesson._id,
      meta: {},
    });

    res.json({ ok: true, id: String(lesson._id) });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /api/teacher/lessons/:id/videos
 * Full replace: add, edit, remove and reorder in one call.
 */
router.put("/:id/videos", validateParams(idParam), validateBody(videosPutSchema), async (req, res, next) => {
  try {
    const lesson = await findLesson(req, req.validatedParams.id);
    const before = (lesson.videos || []).length;

    applyVideoReplace(lesson, req.body.videos);
    await lesson.save();

    await audit(req, {
      action: "lesson.videos.replaced",
      entityType: "Lesson",
      entityId: lesson._id,
      meta: { before, after: lesson.videos.length },
    });

    res.json(lessonTeacherView(lesson));
  } catch (error) {
    next(error);
  }
});

export default router;
