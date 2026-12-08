import { Router } from "express";
import { Course, Enrollment } from "../../models/index.js";
import { courseFilterFor, loadStudentContext } from "../../services/studentData.js";
import { studentAccessLive } from "../../services/access.js";
import { subscriptionIsActive } from "../../services/subscription.js";
import { iso } from "../../utils/dates.js";

const router = Router();

/**
 * GET /api/student/overview
 * Every count uses the same filter as the matching list endpoint.
 */
router.get("/", async (req, res, next) => {
  try {
    const { user, academy, subscription } = await loadStudentContext(req);
    const filter = await courseFilterFor(user);

    const [availableCourses, courses, enrollments] = await Promise.all([
      Course.countDocuments(filter),
      Course.find(filter).select("_id title subject coverTone"),
      Enrollment.find({ studentId: user._id, academyId: user.academyId })
        .sort({ createdAt: -1 })
        .populate("courseId", "title subject coverTone status"),
    ]);

    const enrolledCourses = enrollments.filter((e) => e.status === "approved").length;
    const pendingEnrollments = enrollments.filter((e) => e.status === "pending").length;

    const continueList = enrollments
      .filter((e) => e.status === "approved" && e.courseId)
      .slice(0, 6)
      .map((e) => ({
        enrollmentId: String(e._id),
        courseId: String(e.courseId._id),
        title: e.courseId.title,
        subject: e.courseId.subject,
        coverTone: e.courseId.coverTone,
        // Progress tracking is not implemented yet. The UI must say "Open course".
        lastLesson: null,
      }));

    const recent = enrollments.slice(0, 6).map((e) => ({
      id: String(e._id),
      title: e.courseId?.title || "Course",
      status: e.status,
      createdAt: iso(e.createdAt),
    }));

    const alerts = [];
    if (academy?.suspended) {
      alerts.push({ tone: "warning", message: "Your academy is suspended. Contact your teacher." });
    }
    if (!subscriptionIsActive(subscription)) {
      alerts.push({
        tone: "warning",
        message: "Your academy's subscription has expired. Lessons are paused.",
      });
    }
    if (!studentAccessLive(user)) {
      alerts.push({
        tone: "warning",
        message: "Your access has expired. Ask your teacher to extend it.",
      });
    }

    res.json({
      stats: { availableCourses, enrolledCourses, pendingEnrollments },
      continue: continueList,
      recent,
      access: {
        approved: user.studentProfile?.approvalStatus === "approved",
        expiresAt: iso(user.studentProfile?.accessExpiresAt),
        exam: user.studentProfile?.exam,
        examYear: user.studentProfile?.examYear,
        grade: user.studentProfile?.grade,
      },
      alerts,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
