import { isFuture } from "../utils/dates.js";
import { subscriptionIsActive } from "./subscription.js";

/**
 * Grade defaults from the contract:
 *   10 -> {10}, 11 -> {10,11}, 12 -> {12}, 13 -> {12,13}
 * plus any explicit allowedGrades the teacher granted.
 */
export function allowedGradesFor(profile) {
  const grade = profile?.grade;
  const defaults = { 10: [10], 11: [10, 11], 12: [12], 13: [12, 13] };
  const base = defaults[grade] || [];
  const extra = Array.isArray(profile?.allowedGrades)
    ? profile.allowedGrades
    : [];
  return [...new Set([...base, ...extra])].sort((a, b) => a - b);
}

export function studentApproved(user) {
  return user?.studentProfile?.approvalStatus === "approved";
}

export function studentAccessLive(user, now = new Date()) {
  return isFuture(user?.studentProfile?.accessExpiresAt, now);
}

export function courseMatchesCohort(course, profile) {
  if (!course || !profile) return false;
  return (
    course.exam === profile.exam &&
    Number(course.examYear) === Number(profile.examYear)
  );
}

/**
 * Why an APPROVED enrollment cannot be used right now.
 * Always one of the six reasons the contract allows, or null when usable.
 */
export function enrollmentUnavailableReason({
  academy,
  subscription,
  user,
  course,
  sharedCourse = false,
  now = new Date(),
}) {
  if (academy?.suspended) return "ACADEMY_SUSPENDED";
  if (!subscriptionIsActive(subscription, now)) return "SUBSCRIPTION_EXPIRED";
  if (!studentAccessLive(user, now)) return "ACCESS_EXPIRED";
  if (!sharedCourse && !courseMatchesCohort(course, user?.studentProfile))
    return "COHORT_MISMATCH";
  if (course?.status === "archived") return "ARCHIVED";
  if (course?.status !== "published") return "UNPUBLISHED";
  return null;
}

/**
 * Every rule that must pass before a lesson's video URLs may be returned.
 * Order matters: the first failure is the reason reported to the student.
 */
export function evaluateLessonAccess({
  user,
  academy,
  subscription,
  enrollment,
  course,
  lesson,
  sharedCourse = false,
  now = new Date(),
}) {
  const profile = user?.studentProfile;

  if (!user) return { available: false, reason: "UNAUTHENTICATED" };
  if (!studentApproved(user))
    return { available: false, reason: "STUDENT_NOT_APPROVED" };
  if (!academy || academy.applicationStatus !== "approved") {
    return { available: false, reason: "ACADEMY_NOT_APPROVED" };
  }
  if (academy.suspended)
    return { available: false, reason: "ACADEMY_SUSPENDED" };
  if (!subscriptionIsActive(subscription, now)) {
    return { available: false, reason: "SUBSCRIPTION_EXPIRED" };
  }
  if (!studentAccessLive(user, now))
    return { available: false, reason: "ACCESS_EXPIRED" };
  const sharedLesson =
    lesson &&
    course.exam === profile?.exam &&
    lesson.sharedExamYears?.includes(Number(profile.examYear));
  if (
    !courseMatchesCohort(course, profile) &&
    !(lesson ? sharedLesson : sharedCourse)
  ) {
    return { available: false, reason: "COHORT_MISMATCH" };
  }
  if (enrollment?.status === "revoked") return { available: false, reason: "ACCESS_REVOKED" };
  if (!enrollment || enrollment.status !== "approved") {
    return { available: false, reason: "ENROLLMENT_NOT_APPROVED" };
  }
  if (course.status === "archived")
    return { available: false, reason: "COURSE_ARCHIVED" };
  if (course.status !== "published")
    return { available: false, reason: "COURSE_UNPUBLISHED" };

  if (lesson) {
    if (lesson.status !== "published") {
      return { available: false, reason: "LESSON_UNPUBLISHED" };
    }
    if (
      lesson.publishAt &&
      new Date(lesson.publishAt).getTime() > now.getTime()
    ) {
      return { available: false, reason: "LESSON_SCHEDULED" };
    }
    if (!allowedGradesFor(profile).includes(lesson.grade)) {
      return { available: false, reason: "GRADE_LOCKED" };
    }
    // Optional class restriction: only enforced when both sides name a class.
    if (
      lesson.classId &&
      enrollment.classId &&
      String(lesson.classId) !== String(enrollment.classId)
    ) {
      return { available: false, reason: "CLASS_RESTRICTED" };
    }
  }

  return { available: true, reason: null };
}

/** Human readable lock text for the learning list. */
export function lockMessage(reason) {
  const messages = {
    STUDENT_NOT_APPROVED: "Your account is waiting for teacher approval.",
    ACADEMY_NOT_APPROVED: "This academy is not active yet.",
    ACADEMY_SUSPENDED: "This academy is suspended. Contact your teacher.",
    SUBSCRIPTION_EXPIRED:
      "This academy's subscription has expired. Contact your teacher.",
    ACCESS_EXPIRED: "Your access has expired. Contact your teacher.",
    COHORT_MISMATCH: "This course is for a different exam or year.",
    ENROLLMENT_NOT_APPROVED: "Your enrollment is not approved yet.",
    ACCESS_REVOKED: "Your teacher removed access to this course. Contact your academy for help.",
    COURSE_ARCHIVED: "This course has been archived.",
    COURSE_UNPUBLISHED: "This course is not published yet.",
    LESSON_UNPUBLISHED: "This lesson is not published yet.",
    LESSON_SCHEDULED: "This lesson opens later.",
    GRADE_LOCKED:
      "This lesson is for another grade. Ask your teacher for access.",
    CLASS_RESTRICTED: "This lesson belongs to another class.",
  };
  return messages[reason] || "This lesson is not available.";
}

export default {
  allowedGradesFor,
  studentApproved,
  studentAccessLive,
  courseMatchesCohort,
  enrollmentUnavailableReason,
  evaluateLessonAccess,
  lockMessage,
};
