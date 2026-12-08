import { withCapacity, academyMutation, assertCapacity } from "../../services/planLimits.js";
import { Router } from "express";
import { deleteCourse } from "../../services/permanentDelete.js";
import { requireOwner } from "../../middleware/auth.js";
import { Course, ClassBatch, Lesson, Enrollment } from "../../models/index.js";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../../middleware/validate.js";
import {
  courseCreateSchema,
  coursePatchSchema,
  classCreateSchema,
  lessonCreateSchema,
  idParam,
  courseIdParam,
  listQuerySchema,
} from "../../utils/schemas.js";
import { conflict, notFound } from "../../utils/errors.js";
import {
  courseListItem,
  classView,
  lessonTeacherView,
} from "../../services/serialize.js";
import { normalizeVideos } from "../../services/videos.js";
import { audit } from "../../services/audit.js";

const router = Router();
router.delete("/:id/permanent", requireOwner, validateParams(idParam), async (req, res) => {
  await deleteCourse(req.user.academyId, req.validatedParams.id, req.app.locals.storage);
  res.json({ ok: true });
});

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function findCourse(req, id) {
  const course = await Course.findOne({
    _id: id,
    academyId: req.user.academyId,
  });
  if (!course)
    throw notFound("COURSE_NOT_FOUND", "That course does not exist.");
  if (req.method !== "GET" && course.deletionPending) {
    throw conflict("COURSE_DELETION_PENDING", "This course is awaiting permanent deletion.");
  }
  return course;
}

/** GET /api/teacher/courses */
router.get("/", validateQuery(listQuerySchema), async (req, res, next) => {
  try {
    const { q, status } = req.validatedQuery;
    const filter = { academyId: req.user.academyId };
    if (status) filter.status = status;
    if (q) filter.title = new RegExp(escapeRegex(q), "i");

    const courses = await Course.find(filter).sort({ createdAt: -1 });
    const ids = courses.map((c) => c._id);

    const [lessons, classes, enrollments] = await Promise.all([
      Lesson.aggregate([
        { $match: { courseId: { $in: ids } } },
        { $group: { _id: "$courseId", count: { $sum: 1 } } },
      ]),
      ClassBatch.aggregate([
        { $match: { courseId: { $in: ids } } },
        { $group: { _id: "$courseId", count: { $sum: 1 } } },
      ]),
      Enrollment.aggregate([
        { $match: { courseId: { $in: ids } } },
        { $group: { _id: "$courseId", count: { $sum: 1 } } },
      ]),
    ]);

    const map = (rows) => new Map(rows.map((r) => [String(r._id), r.count]));
    const lessonMap = map(lessons);
    const classMap = map(classes);
    const enrollmentMap = map(enrollments);

    res.json(
      courses.map((course) =>
        courseListItem(course, {
          lessonCount: lessonMap.get(String(course._id)) || 0,
          classCount: classMap.get(String(course._id)) || 0,
          enrollmentCount: enrollmentMap.get(String(course._id)) || 0,
        }),
      ),
    );
  } catch (error) {
    next(error);
  }
});

/** POST /api/teacher/courses - always starts as a draft. */
router.post("/", validateBody(courseCreateSchema), async (req, res, next) => {
  try {
    const course = await withCapacity(req.user.academyId, "maxCourses", () =>
      Course.create({
        ...req.body,
        academyId: req.user.academyId,
        createdBy: req.user._id,
        status: "draft",
      }),
    );

    await audit(req, {
      action: "course.created",
      entityType: "Course",
      entityId: course._id,
      meta: { title: course.title },
    });

    res.status(201).json(courseListItem(course));
  } catch (error) {
    next(error);
  }
});

/** GET /api/teacher/courses/:id - course with classes and lessons. */
router.get("/:id", validateParams(idParam), async (req, res, next) => {
  try {
    const course = await findCourse(req, req.validatedParams.id);

    const [classes, lessons, enrollmentCount] = await Promise.all([
      ClassBatch.find({ courseId: course._id }).sort({ createdAt: 1 }),
      Lesson.find({ courseId: course._id }).sort({
        sortOrder: 1,
        createdAt: 1,
      }),
      Enrollment.countDocuments({ courseId: course._id }),
    ]);

    res.json({
      ...courseListItem(course, { enrollmentCount }),
      classes: classes.map(classView),
      lessons: lessons.map(lessonTeacherView),
    });
  } catch (error) {
    next(error);
  }
});

/** PATCH /api/teacher/courses/:id - publication happens through status. */
router.patch(
  "/:id",
  validateParams(idParam),
  validateBody(coursePatchSchema),
  academyMutation(async (req, res, next) => {
    try {
      const course = await findCourse(req, req.validatedParams.id);
      const before = course.status;
      if (
        req.user.role === "assistant" &&
        req.body.fee !== undefined &&
        req.body.fee !== Number(course.fee)
      ) {
        return res
          .status(403)
          .json({
            error: {
              code: "ASSISTANT_FORBIDDEN",
              message: "Only the academy owner can change a course fee.",
            },
          });
      }

      const save = async () => {
        Object.assign(course, req.body);
        return course.save();
      };
      if (
        before === "archived" &&
        req.body.status &&
        req.body.status !== "archived"
      ) {
        await assertCapacity(req.user.academyId, "maxCourses");
      }
      await save();

      if (req.body.status && req.body.status !== before) {
        await audit(req, {
          action: `course.${req.body.status}`,
          entityType: "Course",
          entityId: course._id,
          meta: { from: before, to: req.body.status },
        });
      }

      res.json(courseListItem(course));
    } catch (error) {
      next(error);
    }
  }),
);

/** DELETE /api/teacher/courses/:id - soft archive, history preserved. */
router.delete("/:id", validateParams(idParam), async (req, res, next) => {
  try {
    const course = await findCourse(req, req.validatedParams.id);
    course.status = "archived";
    await course.save();

    await audit(req, {
      action: "course.archived",
      entityType: "Course",
      entityId: course._id,
      meta: {},
    });

    res.json(courseListItem(course));
  } catch (error) {
    next(error);
  }
});

/* ------------------------------------------------------------------ classes */

router.get(
  "/:courseId/classes",
  validateParams(courseIdParam),
  async (req, res, next) => {
    try {
      const course = await findCourse(req, req.validatedParams.courseId);
      const classes = await ClassBatch.find({ courseId: course._id }).sort({
        createdAt: 1,
      });
      res.json(classes.map(classView));
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/:courseId/classes",
  validateParams(courseIdParam),
  validateBody(classCreateSchema),
  academyMutation(async (req, res, next) => {
    try {
      const course = await findCourse(req, req.validatedParams.courseId);
      const batch = await ClassBatch.create({
        ...req.body,
        academyId: req.user.academyId,
        courseId: course._id,
      });

      await audit(req, {
        action: "class.created",
        entityType: "ClassBatch",
        entityId: batch._id,
        meta: { courseId: String(course._id) },
      });

      res.status(201).json(classView(batch));
    } catch (error) {
      next(error);
    }
  }),
);

/* ------------------------------------------------------------------ lessons */

router.get(
  "/:courseId/lessons",
  validateParams(courseIdParam),
  async (req, res, next) => {
    try {
      const course = await findCourse(req, req.validatedParams.courseId);
      const lessons = await Lesson.find({ courseId: course._id }).sort({
        sortOrder: 1,
        createdAt: 1,
      });
      res.json(lessons.map(lessonTeacherView));
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/:courseId/lessons",
  validateParams(courseIdParam),
  validateBody(lessonCreateSchema),
  academyMutation(async (req, res, next) => {
    try {
      const course = await findCourse(req, req.validatedParams.courseId);
      const { videos, classId, publishAt, ...rest } = req.body;

      if (classId) {
        const batch = await ClassBatch.findOne({
          _id: classId,
          courseId: course._id,
          academyId: req.user.academyId,
        });
        if (!batch) {
          throw notFound(
            "CLASS_NOT_FOUND",
            "That class does not belong to this course.",
          );
        }
      }

      const lesson = await Lesson.create({
        ...rest,
        academyId: req.user.academyId,
        courseId: course._id,
        classId: classId || null,
        publishAt: publishAt ? new Date(publishAt) : null,
        status: "draft",
        videos: videos ? normalizeVideos(videos) : [],
      });

      await audit(req, {
        action: "lesson.created",
        entityType: "Lesson",
        entityId: lesson._id,
        meta: { courseId: String(course._id), grade: lesson.grade },
      });

      res.status(201).json(lessonTeacherView(lesson));
    } catch (error) {
      next(error);
    }
  }),
);

export default router;
