import { Router } from "express";
import { PaymentSubmission } from "../../models/index.js";
import { paymentView } from "../../services/serialize.js";

const router = Router();

/** GET /api/student/payments - flat list with course titles. */
router.get("/", async (req, res, next) => {
  try {
    const payments = await PaymentSubmission.find({
      studentId: req.user._id,
      academyId: req.user.academyId,
    })
      .sort({ createdAt: -1 })
      .populate("courseId", "title subject");

    res.json(
      payments.map((payment) =>
        paymentView(payment, {
          courseId: payment.courseId ? String(payment.courseId._id) : null,
          courseTitle: payment.courseId?.title || "",
          enrollmentId: String(payment.enrollmentId),
        })
      )
    );
  } catch (error) {
    next(error);
  }
});

export default router;
