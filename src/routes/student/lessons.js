import { Router } from "express";
import { Course, Enrollment, Lesson } from "../../models/index.js";
import { validateParams } from "../../middleware/validate.js";
import { idParam } from "../../utils/schemas.js";
import { forbidden, notFound } from "../../utils/errors.js";
import { loadStudentContext } from "../../services/studentData.js";
import { evaluateLessonAccess, lockMessage } from "../../services/access.js";
import { iso } from "../../utils/dates.js";

const router = Router();

/**
 * GET /api/student/lessons/:id
 * The only student endpoint that returns video URLs. Every access rule must
 * pass; otherwise 403 with a specific code and no URLs in the body.
 */
router.get("/:id", validateParams(idParam), async (req, res, next) => {
  try {
    const { user, academy, subscription } = await loadStudentContext(req);

    const lesson = await Lesson.findOne({
      _id: req.validatedParams.id,
      academyId: user.academyId,
    });
    if (!lesson) throw notFound("LESSON_NOT_FOUND", "That lesson does not exist.");

    const course = await Course.findOne({ _id: lesson.courseId, academyId: user.academyId });
    if (!course) throw notFound("LESSON_NOT_FOUND", "That lesson does not exist.");

    const enrollment = await Enrollment.findOne({
      studentId: user._id,
      courseId: course._id,
      academyId: user.academyId,
    });

    const check = evaluateLessonAccess({
      user,
      academy,
      subscription,
      enrollment,
      course,
      lesson,
    });

    if (!check.available) {
      throw forbidden(check.reason, lockMessage(check.reason));
    }

    res.json({
      id: String(lesson._id),
      title: lesson.title,
      description: lesson.description || "",
      grade: lesson.grade,
      term: lesson.term,
      category: lesson.category,
      courseId: String(course._id),
      videos: (lesson.videos || [])
        .slice()
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
        .map((video) => ({
          id: String(video._id),
          title: video.title,
          type: video.type,
          url: video.url,
          description: video.description || "",
          liveAt: iso(video.liveAt),
        })),
    });
  } catch (error) {
    next(error);
  }
});

export default router;
