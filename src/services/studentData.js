import { allowedGradesFor } from "./access.js";
import {
  Academy,
  Course,
  Enrollment,
  Lesson,
  Subscription,
} from "../models/index.js";

/**
 * The single source of truth for "courses this student may see".
 * The overview count and the course list both use it, so they can never drift.
 */
export async function sharedCourseIdsFor(user) {
  const profile = user.studentProfile || {};
  return Lesson.distinct("courseId", {
    ...visiblePublishedLessons(user),
    sharedExamYears: profile.examYear,
  });
}

export function visiblePublishedLessons(user) {
  return {
    academyId: user.academyId,
    status: "published",
    grade: { $in: allowedGradesFor(user.studentProfile) },
    $or: [{ publishAt: null }, { publishAt: { $lte: new Date() } }],
  };
}

export async function courseFilterFor(user) {
  const profile = user.studentProfile || {};
  return {
    academyId: user.academyId,
    status: "published",
    exam: profile.exam,
    $or: [
      { examYear: profile.examYear },
      { _id: { $in: await sharedCourseIdsFor(user) } },
    ],
  };
}

export async function loadStudentContext(req) {
  const [academy, subscription] = await Promise.all([
    Academy.findById(req.user.academyId),
    Subscription.findOne({ academyId: req.user.academyId }),
  ]);
  return { user: req.user, academy, subscription };
}

export async function enrollmentFor(user, courseId) {
  return Enrollment.findOne({
    studentId: user._id,
    courseId,
    academyId: user.academyId,
  });
}

export async function enrollmentsFor(user) {
  return Enrollment.find({ studentId: user._id, academyId: user.academyId });
}

export async function courseInAcademy(academyId, courseId) {
  return Course.findOne({ _id: courseId, academyId });
}

export default {
  courseFilterFor,
  loadStudentContext,
  enrollmentFor,
  enrollmentsFor,
  courseInAcademy,
};
