import { Router } from "express";
import { Enrollment, PaymentSubmission, User } from "../../models/index.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import { paymentReviewSchema, idParam } from "../../utils/schemas.js";
import { conflict, notFound } from "../../utils/errors.js";
import { paymentView } from "../../services/serialize.js";
import { audit } from "../../services/audit.js";
import { academyMutation } from "../../services/planLimits.js";

const router = Router();

/**
 * POST /api/teacher/payments/:id/review
 *
 * Idempotent by construction: the conditional update on status "submitted"
 * means exactly one caller can flip the payment, and only that caller runs the
 * enrollment side effects. A double click returns the same result.
 */
router.post(
  "/:id/review",
  validateParams(idParam),
  validateBody(paymentReviewSchema),
  academyMutation(async (req, res, next) => {
    try {
      const payment = await PaymentSubmission.findOne({
        _id: req.validatedParams.id,
        academyId: req.user.academyId,
      });
      if (!payment) throw notFound("PAYMENT_NOT_FOUND", "That payment does not exist.");

      const { decision, reason } = req.body;

      const alreadyReviewed = payment.status === decision;

      // Opposite decision after a review: refuse rather than silently flip.
      if (payment.status !== "submitted" && !alreadyReviewed) {
        throw conflict(
          "PAYMENT_ALREADY_REVIEWED",
          "That payment has already been reviewed."
        );
      }

      if (alreadyReviewed && await PaymentSubmission.exists({
        enrollmentId: payment.enrollmentId,
        _id: { $ne: payment._id },
        createdAt: { $gt: payment.createdAt },
      })) return res.json({ ...paymentView(payment), alreadyReviewed: true });

      const flipped = alreadyReviewed ? payment : await PaymentSubmission.findOneAndUpdate(
        { _id: payment._id, academyId: req.user.academyId, status: "submitted" },
        {
          $set: {
            status: decision,
            reviewedBy: req.user._id,
            reviewedAt: new Date(),
            reviewReason: reason || "",
          },
        },
        { new: true }
      );

      // Another request won the race. Return the stored result, run no effects.
      if (!flipped) {
        const current = await PaymentSubmission.findById(payment._id);
        return res.json({ ...paymentView(current), alreadyReviewed: true });
      }

      if (decision === "approved") {
        await Enrollment.updateOne(
          { _id: payment.enrollmentId, academyId: req.user.academyId },
          { $set: { paymentStatus: "approved" } }
        );

        // Approve the matching pending enrollment only if the student is approved.
        const student = await User.findOne({
          _id: payment.studentId,
          academyId: req.user.academyId,
        });

        if (student?.studentProfile?.approvalStatus === "approved") {
          const approved = await Enrollment.findOneAndUpdate(
            { _id: payment.enrollmentId, academyId: req.user.academyId, status: "pending" },
            {
              $set: {
                status: "approved",
                approvedAt: new Date(),
                approvedBy: req.user._id,
                rejectionReason: "",
              },
            },
            { new: true }
          );

          if (approved) {
            await audit(req, {
              action: "enrollment.approved",
              entityType: "Enrollment",
              entityId: approved._id,
              meta: { via: "payment.review" },
            });
          }
        }
      } else {
        await Enrollment.updateOne(
          { _id: payment.enrollmentId, academyId: req.user.academyId },
          { $set: { paymentStatus: "rejected" } }
        );
      }

      if (!alreadyReviewed) await audit(req, {
        action: `payment.${decision}`,
        entityType: "PaymentSubmission",
        entityId: payment._id,
        meta: { enrollmentId: String(payment.enrollmentId) },
      });

      return res.json({ ...paymentView(flipped), alreadyReviewed });
    } catch (error) {
      next(error);
    }
  })
);

export default router;
