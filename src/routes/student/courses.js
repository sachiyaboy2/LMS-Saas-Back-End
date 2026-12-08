import { Router } from "express";
import { Course, ClassBatch, Lesson, Enrollment } from "../../models/index.js";
import { courseFilterFor, visiblePublishedLessons } from "../../services/studentData.js";
import { courseListItem } from "../../services/serialize.js";
import { notFound } from "../../utils/errors.js";
import { validateParams, validateQuery } from "../../middleware/validate.js";
import { idParam, listQuerySchema } from "../../utils/schemas.js";

const router = Router();

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * GET /api/student/courses
 * Published, in the student's academy and cohort. Same filter as the overview count.
 */
router.get("/", validateQuery(listQuerySchema), async (req, res, next) => {
  try {
    const { q, subject } = req.validatedQuery;
    const filter = await courseFilterFor(req.user);

    if (subject) filter.subject = subject;
    if (q) filter.title = new RegExp(escapeRegex(q), "i");

    const courses = await Course.find(filter).sort({ createdAt: -1 });
    const courseIds = courses.map((c) => c._id);
    const homeCohortIds = courses
      .filter((course) => course.examYear === req.user.studentProfile.examYear)
      .map((course) => course._id);

    const [lessonCounts, classCounts, enrollments] = await Promise.all([
      Lesson.aggregate([
        {
          $match: {
            courseId: { $in: courseIds },
            ...visiblePublishedLessons(req.user),
            $and: [{ $or: [
              { courseId: { $in: homeCohortIds } },
              { sharedExamYears: req.user.studentProfile.examYear },
            ] }],
          },
        },
        { $group: { _id: "$courseId", count: { $sum: 1 } } },
      ]),
      ClassBatch.aggregate([
        { $match: { courseId: { $in: courseIds }, status: "active" } },
        { $group: { _id: "$courseId", count: { $sum: 1 } } },
      ]),
      Enrollment.find({
        studentId: req.user._id,
        courseId: { $in: courseIds },
      }),
    ]);

    const lessonsByCourse = new Map(
      lessonCounts.map((r) => [String(r._id), r.count]),
    );
    const classesByCourse = new Map(
      classCounts.map((r) => [String(r._id), r.count]),
    );
    const enrollmentByCourse = new Map(
      enrollments.map((e) => [String(e.courseId), e]),
    );

    res.json(
      courses.map((course) => {
        const enrollment = enrollmentByCourse.get(String(course._id));
        return courseListItem(course, {
          lessonCount: lessonsByCourse.get(String(course._id)) || 0,
          classCount: classesByCourse.get(String(course._id)) || 0,
          enrolled: enrollment?.status === "approved",
          enrollmentStatus: enrollment?.status || null,
          enrollmentId: enrollment ? String(enrollment._id) : null,
        });
      }),
    );
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/student/courses/:id
 * Metadata and counts for everybody in the cohort. Lesson titles and videos
 * only appear through the learning endpoints after every access rule passes.
 */
router.get("/:id", validateParams(idParam), async (req, res, next) => {
  try {
    const course = await Course.findOne({
      _id: req.validatedParams.id,
      ...(await courseFilterFor(req.user)),
    });
    if (!course)
      throw notFound("COURSE_NOT_FOUND", "That course does not exist.");

    const [classes, lessons, enrollment] = await Promise.all([
      ClassBatch.find({ courseId: course._id, status: "active" }).sort({
        name: 1,
      }),
      Lesson.find({ courseId: course._id, ...visiblePublishedLessons(req.user) }).select(
        "grade term category sharedExamYears",
      ),
      Enrollment.findOne({ studentId: req.user._id, courseId: course._id }),
    ]);

    const visibleLessons = lessons.filter(
      (lesson) =>
        Number(course.examYear) === req.user.studentProfile.examYear ||
        lesson.sharedExamYears?.includes(req.user.studentProfile.examYear),
    );
    const summary = new Map();
    for (const lesson of visibleLessons) {
      const key = `${lesson.grade}|${lesson.term}|${lesson.category}`;
      const current = summary.get(key) || {
        grade: lesson.grade,
        term: lesson.term,
        category: lesson.category,
        count: 0,
      };
      current.count += 1;
      summary.set(key, current);
    }

    res.json({
      ...courseListItem(course),
      classes: classes.map((batch) => ({
        id: String(batch._id),
        name: batch.name,
        schedule: batch.scheduleText || "",
      })),
      lessonSummary: [...summary.values()].sort(
        (a, b) =>
          a.grade - b.grade ||
          a.term - b.term ||
          a.category.localeCompare(b.category),
      ),
      lessonCount: visibleLessons.length,
      enrolled: enrollment?.status === "approved",
      enrollmentStatus: enrollment?.status || null,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
