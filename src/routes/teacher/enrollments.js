import { Router } from "express";
import { z } from "zod";
import { academyMutation } from "../../services/planLimits.js";
import {
  Course,
  Enrollment,
  PaymentSubmission,
  User,
  Asset,
} from "../../models/index.js";
import { validateBody, validateParams, validateQuery } from "../../middleware/validate.js";
import {
  enrollmentApproveSchema,
  enrollmentRejectSchema,
  paymentReviewSchema,
  idParam,
  listQuerySchema,
} from "../../utils/schemas.js";
import { conflict, notFound } from "../../utils/errors.js";
import { paymentView } from "../../services/serialize.js";
import { audit } from "../../services/audit.js";
import { iso } from "../../utils/dates.js";

const router = Router();

router.patch("/:id/access", validateParams(idParam),
  validateBody(z.object({ enabled: z.boolean(), reason: z.string().trim().max(1000).default("") })
    .refine(({ enabled, reason }) => enabled || reason, { path: ["reason"], message: "Enter a reason for removing access." })),
  academyMutation(async (req, res) => {
    const scope = { _id: req.validatedParams.id, academyId: req.user.academyId };
    const { enabled, reason } = req.body;
    const status = enabled ? "approved" : "revoked";
    const enrollment = await Enrollment.findOneAndUpdate(
      { ...scope, status: enabled ? "revoked" : "approved" },
      { $set: { status, rejectionReason: enabled ? "" : reason } }, { new: true },
    );
    if (!enrollment) {
      const current = await Enrollment.findOne(scope).select("status");
      if (!current) throw notFound("ENROLLMENT_NOT_FOUND", "That enrollment does not exist.");
      if (current.status !== status) throw conflict("ACCESS_STATE_INVALID", "Only an approved or revoked enrollment can be changed here.");
      return res.json({ status, changed: false });
    }
    await audit(req, { action: enabled ? "enrollment.access_restored" : "enrollment.access_revoked",
      entityType: "Enrollment", entityId: enrollment._id });
    res.json({ status, changed: true });
  }),
);

async function findEnrollment(req, id) {
  const enrollment = await Enrollment.findOne({ _id: id, academyId: req.user.academyId });
  if (!enrollment) throw notFound("ENROLLMENT_NOT_FOUND", "That enrollment does not exist.");
  return enrollment;
}

function enrollmentRow(enrollment, { student, course, payment }) {
  return {
    id: String(enrollment._id),
    status: enrollment.status,
    paymentStatus: enrollment.paymentStatus,
    accessSource: enrollment.accessSource,
    rejectionReason: enrollment.rejectionReason || "",
    createdAt: iso(enrollment.createdAt),
    updatedAt: iso(enrollment.updatedAt),
    approvedAt: iso(enrollment.approvedAt),
    student: student
      ? { id: String(student._id), name: student.name, email: student.email }
      : null,
    course: course
      ? { id: String(course._id), title: course.title, fee: course.fee, subject: course.subject }
      : null,
    payment: payment ? paymentView(payment) : null,
  };
}

/** GET /api/teacher/enrollments */
router.get("/", validateQuery(listQuerySchema), async (req, res, next) => {
  try {
    const filter = { academyId: req.user.academyId };
    if (req.validatedQuery.status) filter.status = req.validatedQuery.status;

    const enrollments = await Enrollment.find(filter)
      .sort({ createdAt: -1 })
      .populate("studentId", "name email")
      .populate("courseId", "title fee subject");

    const payments = await PaymentSubmission.find({
      enrollmentId: { $in: enrollments.map((e) => e._id) },
    }).sort({ createdAt: -1 });

    const latest = new Map();
    for (const payment of payments) {
      const key = String(payment.enrollmentId);
      if (!latest.has(key)) latest.set(key, payment);
    }

    res.json(
      enrollments.map((enrollment) =>
        enrollmentRow(enrollment, {
          student: enrollment.studentId,
          course: enrollment.courseId,
          payment: latest.get(String(enrollment._id)) || null,
        })
      )
    );
  } catch (error) {
    next(error);
  }
});

/** GET /api/teacher/enrollments/:id - full history plus a signed receipt URL. */
router.get("/:id", validateParams(idParam), async (req, res, next) => {
  try {
    const enrollment = await findEnrollment(req, req.validatedParams.id);
    const [student, course, payments] = await Promise.all([
      User.findById(enrollment.studentId).select("name email"),
      Course.findOne({ _id: enrollment.courseId, academyId: req.user.academyId }),
      PaymentSubmission.find({ enrollmentId: enrollment._id }).sort({ createdAt: -1 }),
    ]);

    const storage = req.app.locals.storage;
    const withUrls = await Promise.all(
      payments.map(async (payment) => {
        let receiptUrl = null;
        if (payment.assetId) {
          const asset = await Asset.findOne({
            _id: payment.assetId,
            academyId: req.user.academyId,
          });
          if (asset) {
            const signed = await storage.signedUrl(
              asset.bucket,
              asset.path,
              req.app.locals.config.signedUrlTtl
            );
            receiptUrl = signed.url;
          }
        }
        return { ...paymentView(payment), receiptUrl };
      })
    );

    res.json({
      ...enrollmentRow(enrollment, { student, course, payment: payments[0] || null }),
      payments: withUrls,
      expectedFee: course?.fee ?? 0,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/teacher/enrollments/:id/approve
 * One action: approve the payment (paid courses) and the enrollment together.
 * Idempotent: a second click returns the same approved enrollment.
 */
router.post(
  "/:id/approve",
  validateParams(idParam),
  validateBody(enrollmentApproveSchema),
  academyMutation(async (req, res, next) => {
    try {
      const enrollment = await findEnrollment(req, req.validatedParams.id);
      const course = await Course.findOne({
        _id: enrollment.courseId,
        academyId: req.user.academyId,
      });
      if (!course) throw notFound("COURSE_NOT_FOUND", "That course does not exist.");

      const isPaid = Number(course.fee) > 0;
      if (enrollment.status === "revoked") {
        throw conflict("ACCESS_REVOKED", "Use Restore access to unlock this enrollment.");
      }

      // Already approved: return it unchanged, never re-run side effects.
      if (enrollment.status === "approved") {
        return res.json({
          id: String(enrollment._id),
          status: enrollment.status,
          paymentStatus: enrollment.paymentStatus,
          alreadyApproved: true,
        });
      }

      if (isPaid) {
        let payment = null;
        if (req.body.paymentId) {
          payment = await PaymentSubmission.findOne({
            _id: req.body.paymentId,
            enrollmentId: enrollment._id,
            academyId: req.user.academyId,
          });
          if (!payment) throw notFound("PAYMENT_NOT_FOUND", "That payment does not exist.");
        } else {
          payment = await PaymentSubmission.findOne({
            enrollmentId: enrollment._id,
            academyId: req.user.academyId,
          }).sort({ createdAt: -1 });
        }

        if (!payment || payment.status === "rejected") {
          throw conflict(
            "PAYMENT_REQUIRED",
            "This is a paid course. Approve a bank payment before approving the enrollment."
          );
        }

        if (payment.status === "submitted") {
          // Conditional: only the caller that flips it performs the side effects.
          const flipped = await PaymentSubmission.findOneAndUpdate(
            { _id: payment._id, status: "submitted" },
            {
              $set: {
                status: "approved",
                reviewedBy: req.user._id,
                reviewedAt: new Date(),
                reviewReason: req.body.note || "",
              },
            },
            { new: true }
          );
          if (flipped) {
            await audit(req, {
              action: "payment.approved",
              entityType: "PaymentSubmission",
              entityId: payment._id,
              meta: { enrollmentId: String(enrollment._id) },
            });
          }
        }
      }

      const updated = await Enrollment.findOneAndUpdate(
        { _id: enrollment._id, academyId: req.user.academyId, status: { $in: ["pending", "rejected"] } },
        {
          $set: {
            status: "approved",
            paymentStatus: isPaid ? "approved" : "none",
            approvedAt: new Date(),
            approvedBy: req.user._id,
            rejectionReason: "",
          },
        },
        { new: true }
      );

      if (updated) {
        await audit(req, {
          action: "enrollment.approved",
          entityType: "Enrollment",
          entityId: enrollment._id,
          meta: { paid: isPaid },
        });
      }

      const current = updated || (await Enrollment.findById(enrollment._id));
      return res.json({
        id: String(current._id),
        status: current.status,
        paymentStatus: current.paymentStatus,
        alreadyApproved: !updated,
      });
    } catch (error) {
      next(error);
    }
  })
);

/** POST /api/teacher/enrollments/:id/reject - the student may resubmit afterwards. */
router.post(
  "/:id/reject",
  validateParams(idParam),
  validateBody(enrollmentRejectSchema),
  academyMutation(async (req, res, next) => {
    try {
      const enrollment = await findEnrollment(req, req.validatedParams.id);
      if (enrollment.status === "revoked") {
        throw conflict("ACCESS_REVOKED", "Use Restore access to change this enrollment.");
      }
      const { reason } = req.body;

      const latest = await PaymentSubmission.findOne({
        enrollmentId: enrollment._id,
        status: "submitted",
      }).sort({ createdAt: -1 });

      if (latest) {
        await PaymentSubmission.updateOne(
          { _id: latest._id, status: "submitted" },
          {
            $set: {
              status: "rejected",
              reviewedBy: req.user._id,
              reviewedAt: new Date(),
              reviewReason: reason,
            },
          }
        );
      }

      enrollment.status = "rejected";
      enrollment.rejectionReason = reason;
      enrollment.paymentStatus = latest ? "rejected" : "none";
      await enrollment.save();

      await audit(req, {
        action: "enrollment.rejected",
        entityType: "Enrollment",
        entityId: enrollment._id,
        meta: {},
      });

      res.json({
        id: String(enrollment._id),
        status: enrollment.status,
        paymentStatus: enrollment.paymentStatus,
        rejectionReason: enrollment.rejectionReason,
      });
    } catch (error) {
      next(error);
    }
  })
);

export default router;
