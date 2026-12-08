import { Router } from "express";
import {
  Course,
  Enrollment,
  PaymentSubmission,
  User,
  ClassBatch,
  Subscription,
} from "../../models/index.js";
import { subscriptionIsActive } from "../../services/subscription.js";
import { daysLeft, iso } from "../../utils/dates.js";

const router = Router();

/** GET /api/teacher/overview - every count from a real query. */
router.get("/", async (req, res, next) => {
  try {
    const academyId = req.user.academyId;

    const [
      pendingStudents,
      pendingPayments,
      publishedCourses,
      activeStudents,
      upcomingClasses,
      recentStudents,
      recentPayments,
      subscription,
    ] = await Promise.all([
      User.countDocuments({
        academyId,
        role: "student",
        "studentProfile.approvalStatus": "pending",
      }),
      PaymentSubmission.countDocuments({ academyId, status: "submitted" }),
      Course.countDocuments({ academyId, status: "published" }),
      User.countDocuments({
        academyId,
        role: "student",
        status: "active",
        "studentProfile.approvalStatus": "approved",
      }),
      ClassBatch.countDocuments({ academyId, status: "active" }),
      User.find({ academyId, role: "student" }).sort({ createdAt: -1 }).limit(5),
      PaymentSubmission.find({ academyId })
        .sort({ createdAt: -1 })
        .limit(5)
        .populate("studentId", "name")
        .populate("courseId", "title"),
      Subscription.findOne({ academyId }),
    ]);

    const alerts = [];
    if (!subscriptionIsActive(subscription)) {
      alerts.push({
        tone: "warning",
        message: "Your subscription has expired. Renew to restore academy access.",
      });
    } else if (daysLeft(subscription?.expiresAt) <= 30) {
      alerts.push({
        tone: "warning",
        message: `Your subscription expires in ${daysLeft(subscription.expiresAt)} days.`,
      });
    }

    res.json({
      stats: {
        pendingStudents,
        pendingPayments,
        publishedCourses,
        activeStudents,
        upcomingClasses,
      },
      subscription: {
        status: subscriptionIsActive(subscription) ? "active" : "expired",
        expiresAt: iso(subscription?.expiresAt),
        planName: subscription?.planName || null,
        daysLeft: daysLeft(subscription?.expiresAt),
      },
      // No identity numbers here, ever.
      recentStudents: recentStudents.map((student) => ({
        id: String(student._id),
        name: student.name,
        exam: student.studentProfile?.exam,
        examYear: student.studentProfile?.examYear,
        grade: student.studentProfile?.grade,
        approvalStatus: student.studentProfile?.approvalStatus,
        createdAt: iso(student.createdAt),
      })),
      recentPayments: recentPayments.map((payment) => ({
        id: String(payment._id),
        studentName: payment.studentId?.name || "",
        courseTitle: payment.courseId?.title || "",
        amount: payment.amount,
        status: payment.status,
        submittedAt: iso(payment.createdAt),
      })),
      alerts,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
