import { Router } from "express";
import { Course, Enrollment, Lesson } from "../../models/index.js";
import { validateParams } from "../../middleware/validate.js";
import { idParam } from "../../utils/schemas.js";
import { forbidden, notFound } from "../../utils/errors.js";
import {
  loadStudentContext,
  sharedCourseIdsFor,
  visiblePublishedLessons,
} from "../../services/studentData.js";
import {
  allowedGradesFor,
  courseMatchesCohort,
  enrollmentUnavailableReason,
  evaluateLessonAccess,
  lockMessage,
} from "../../services/access.js";
import {
  courseListItem,
  lessonLearningView,
} from "../../services/serialize.js";
import { iso } from "../../utils/dates.js";

const router = Router();

/** GET /api/student/learning - approved enrollments with availability. */
router.get("/", async (req, res, next) => {
  try {
    const { user, academy, subscription } = await loadStudentContext(req);

    const enrollments = await Enrollment.find({
      studentId: user._id,
      academyId: user.academyId,
      status: { $in: ["approved", "revoked"] },
    })
      .sort({ createdAt: -1 })
      .populate("courseId");

    const courseIds = enrollments.map((e) => e.courseId?._id).filter(Boolean);
    const homeCohortIds = enrollments
      .filter((e) => courseMatchesCohort(e.courseId, user.studentProfile))
      .map((e) => e.courseId._id);
    const counts = await Lesson.aggregate([
      {
        $match: {
          courseId: { $in: courseIds },
          ...visiblePublishedLessons(user),
          $and: [{ $or: [
            { courseId: { $in: homeCohortIds } },
            { sharedExamYears: user.studentProfile.examYear },
          ] }],
        },
      },
      { $group: { _id: { courseId: "$courseId", category: "$category" }, count: { $sum: 1 } } },
    ]);
    const countsByCourse = new Map();
    for (const { _id, count } of counts) {
      const key = String(_id.courseId);
      const categories = countsByCourse.get(key) || {};
      categories[_id.category] = count;
      countsByCourse.set(key, categories);
    }

    const shared = new Set((await sharedCourseIdsFor(user)).map(String));
    res.json(
      enrollments
        .filter((e) => e.courseId)
        .map((enrollment) => {
          const course = enrollment.courseId;
          const reason = enrollment.status === "revoked" ? "ACCESS_REVOKED" : enrollmentUnavailableReason({
            academy,
            subscription,
            user,
            course,
            sharedCourse:
              course.exam === user.studentProfile.exam &&
              shared.has(String(course._id)),
          });
          const categoryCounts = countsByCourse.get(String(course._id)) || {};
          return {
            enrollmentId: String(enrollment._id),
            courseId: String(course._id),
            title: course.title,
            subject: course.subject,
            coverTone: course.coverTone,
            lessonCount: Object.values(categoryCounts).reduce((total, count) => total + count, 0),
            categoryCounts,
            accessAvailable: reason === null,
            unavailableReason: reason,
          };
        }),
    );
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/student/learning/:courseId
 * Locked lesson metadata may be listed, but never with URLs.
 */
router.get("/:courseId", async (req, res, next) => {
  try {
    const { user, academy, subscription } = await loadStudentContext(req);
    const courseId = req.params.courseId;

    if (!/^[a-f0-9]{24}$/i.test(courseId)) {
      throw notFound("COURSE_NOT_FOUND", "That course does not exist.");
    }

    const course = await Course.findOne({
      _id: courseId,
      academyId: user.academyId,
    });
    if (!course)
      throw notFound("COURSE_NOT_FOUND", "That course does not exist.");

    const enrollment = await Enrollment.findOne({
      studentId: user._id,
      courseId,
      academyId: user.academyId,
    });

    const sameCohort = courseMatchesCohort(course, user.studentProfile);
    const sharedCourse =
      course.exam === user.studentProfile.exam &&
      (await sharedCourseIdsFor(user)).some((id) => String(id) === courseId);
    const base = evaluateLessonAccess({
      user,
      academy,
      subscription,
      enrollment,
      course,
      sharedCourse,
    });
    const grades = allowedGradesFor(user.studentProfile);

    const lessons = await Lesson.find({
      courseId,
      academyId: user.academyId,
      status: "published",
      ...(!sameCohort ? { sharedExamYears: user.studentProfile.examYear } : {}),
    }).sort({
      grade: 1,
      term: 1,
      sortOrder: 1,
      createdAt: 1,
    });

    res.json({
      course: courseListItem(course),
      access: { available: base.available, reason: base.reason },
      grades,
      terms: [1, 2, 3],
      categories: ["theory", "revision", "paper", "practical"],
      lessons: lessons.map((lesson) => {
        const check = evaluateLessonAccess({
          user,
          academy,
          subscription,
          enrollment,
          course,
          lesson,
        });
        return lessonLearningView(lesson, {
          locked: !check.available,
          lockReason: check.available ? null : lockMessage(check.reason),
        });
      }),
    });
  } catch (error) {
    next(error);
  }
});

export default router;
