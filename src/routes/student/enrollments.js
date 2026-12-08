import { Router } from "express";
import { academyMutation } from "../../services/planLimits.js";
import {
  Academy,
  Course,
  Enrollment,
  PaymentSubmission,
  Asset,
} from "../../models/index.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import {
  receiptUpload,
  assertUpload,
  RECEIPT_RULES,
} from "../../middleware/upload.js";
import {
  enrollmentCreateSchema,
  paymentUploadSchema,
  idParam,
} from "../../utils/schemas.js";
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
} from "../../utils/errors.js";
import {
  loadStudentContext,
  courseFilterFor,
  sharedCourseIdsFor,
} from "../../services/studentData.js";
import {
  enrollmentUnavailableReason,
  evaluateLessonAccess,
  lockMessage,
} from "../../services/access.js";
import { paymentView } from "../../services/serialize.js";
import { buildAssetPath, BUCKETS } from "../../services/storage.js";
import { audit } from "../../services/audit.js";
import { iso } from "../../utils/dates.js";

const router = Router();

function courseSummary(course) {
  if (!course) return null;
  return {
    id: String(course._id),
    title: course.title,
    subject: course.subject,
    exam: course.exam,
    examYear: course.examYear,
    fee: course.fee,
    publicationState: course.status,
    archived: course.status === "archived",
    coverTone: course.coverTone,
  };
}

/** GET /api/student/enrollments */
router.get("/", async (req, res, next) => {
  try {
    const { user, academy, subscription } = await loadStudentContext(req);

    const enrollments = await Enrollment.find({
      studentId: user._id,
      academyId: user.academyId,
    })
      .sort({ createdAt: -1 })
      .populate("courseId");

    const ids = enrollments.map((e) => e._id);
    const payments = await PaymentSubmission.find({
      enrollmentId: { $in: ids },
    }).sort({
      createdAt: -1,
    });

    const shared = new Set((await sharedCourseIdsFor(user)).map(String));
    const latest = new Map();
    for (const payment of payments) {
      const key = String(payment.enrollmentId);
      if (!latest.has(key)) latest.set(key, payment);
    }

    res.json(
      enrollments.map((enrollment) => {
        const course = enrollment.courseId;
        const payment = latest.get(String(enrollment._id)) || null;

        const approved = enrollment.status === "approved";
        const reason = approved
          ? enrollmentUnavailableReason({
              academy,
              subscription,
              user,
              course,
              sharedCourse:
                course?.exam === user.studentProfile.exam &&
                shared.has(String(course._id)),
            })
          : null;

        return {
          id: String(enrollment._id),
          status: enrollment.status,
          paymentStatus: enrollment.paymentStatus,
          accessSource: enrollment.accessSource,
          createdAt: iso(enrollment.createdAt),
          updatedAt: iso(enrollment.updatedAt),
          rejectionReason: enrollment.rejectionReason || "",
          course: courseSummary(course),
          payment: payment
            ? {
                id: String(payment._id),
                status: payment.status,
                amount: payment.amount,
                reference: payment.reference || "",
                submittedAt: iso(payment.createdAt),
              }
            : null,
          accessAvailable: approved && reason === null,
          unavailableReason: reason,
        };
      }),
    );
  } catch (error) {
    next(error);
  }
});

/** GET /api/student/enrollments/:id - full payment history, newest first. */
router.get("/:id", validateParams(idParam), async (req, res, next) => {
  try {
    const { user, academy, subscription } = await loadStudentContext(req);

    const enrollment = await Enrollment.findOne({
      _id: req.validatedParams.id,
      studentId: user._id,
      academyId: user.academyId,
    }).populate("courseId");

    if (!enrollment)
      throw notFound("ENROLLMENT_NOT_FOUND", "That enrollment does not exist.");

    const payments = await PaymentSubmission.find({
      enrollmentId: enrollment._id,
    }).sort({
      createdAt: -1,
    });

    const course = enrollment.courseId;
    const approved = enrollment.status === "approved";
    const reason = approved
      ? enrollmentUnavailableReason({
          academy,
          subscription,
          user,
          course,
          sharedCourse:
            course?.exam === user.studentProfile.exam &&
            (await sharedCourseIdsFor(user)).some(
              (id) => String(id) === String(course._id),
            ),
        })
      : null;

    res.json({
      id: String(enrollment._id),
      status: enrollment.status,
      paymentStatus: enrollment.paymentStatus,
      createdAt: iso(enrollment.createdAt),
      updatedAt: iso(enrollment.updatedAt),
      rejectionReason: enrollment.rejectionReason || "",
      course: courseSummary(course),
      payments: payments.map((payment) => paymentView(payment)),
      bankInstructions: academy?.branding?.bankInstructions || "",
      expectedFee: course?.fee ?? 0,
      accessAvailable: approved && reason === null,
      unavailableReason: reason,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/student/enrollments
 * The unique (studentId, courseId) index makes a double click a 409, never a duplicate.
 */
router.post(
  "/",
  validateBody(enrollmentCreateSchema),
  academyMutation(async (req, res, next) => {
    try {
      const { user, academy, subscription } = await loadStudentContext(req);
      const { courseId } = req.body;

      const course = await Course.findOne({
        _id: courseId,
        ...(await courseFilterFor(user)),
      });
      if (!course)
        throw notFound("COURSE_NOT_FOUND", "That course does not exist.");

      const check = evaluateLessonAccess({
        user,
        academy,
        subscription,
        course,
        enrollment: { status: "approved" },
        sharedCourse: true,
      });
      if (!check.available)
        throw forbidden(check.reason, lockMessage(check.reason));
      const isFree = Number(course.fee) === 0;

      const existing = await Enrollment.findOne({
        studentId: user._id,
        courseId,
      });
      if (
        existing &&
        isFree &&
        ["pending", "rejected"].includes(existing.status)
      ) {
        const activated = await Enrollment.findOneAndUpdate(
          { _id: existing._id, status: existing.status },
          {
            $set: {
              status: "approved",
              approvedAt: new Date(),
              rejectionReason: "",
              accessSource: "free",
            },
          },
          { new: true },
        );
        if (activated)
          return res.json({
            id: activated.id,
            courseId,
            status: activated.status,
            paymentStatus: activated.paymentStatus,
          });
      }
      if (existing) {
        throw conflict(
          "ENROLLMENT_EXISTS",
          "You have already requested this course.",
        );
      }

      let enrollment;
      try {
        enrollment = await Enrollment.create({
          academyId: user.academyId,
          studentId: user._id,
          courseId,
          status: isFree ? "approved" : "pending",
          approvedAt: isFree ? new Date() : null,
          accessSource: isFree ? "free" : undefined,
          paymentStatus: "none",
        });
      } catch (error) {
        if (error?.code === 11000) {
          throw conflict(
            "ENROLLMENT_EXISTS",
            "You have already requested this course.",
          );
        }
        throw error;
      }

      await audit(req, {
        action: "enrollment.requested",
        entityType: "Enrollment",
        entityId: enrollment._id,
        meta: { courseId: String(courseId) },
      });

      res.status(201).json({
        id: String(enrollment._id),
        status: enrollment.status,
        paymentStatus: enrollment.paymentStatus,
        courseId: String(courseId),
        createdAt: iso(enrollment.createdAt),
      });
    } catch (error) {
      next(error);
    }
  }),
);

/**
 * POST /api/student/enrollments/:id/payments
 * multipart: receipt (PNG/JPEG/PDF, max 5MB), amount, reference?
 */
router.post(
  "/:id/payments",
  validateParams(idParam),
  receiptUpload,
  academyMutation(async (req, res, next) => {
    try {
      const { user } = await loadStudentContext(req);
      const storage = req.app.locals.storage;

      const enrollment = await Enrollment.findOne({
        _id: req.validatedParams.id,
        studentId: user._id,
        academyId: user.academyId,
      }).populate("courseId");

      if (!enrollment)
        throw notFound(
          "ENROLLMENT_NOT_FOUND",
          "That enrollment does not exist.",
        );

      if (enrollment.status === "revoked") {
        throw forbidden("ACCESS_REVOKED", "Your teacher removed access. Contact your academy before paying again.");
      }
      if (enrollment.status === "approved") {
        throw conflict(
          "ENROLLMENT_ALREADY_APPROVED",
          "This enrollment is already approved.",
        );
      }

      const pending = await PaymentSubmission.findOne({
        enrollmentId: enrollment._id,
        status: "submitted",
      });
      if (pending) {
        throw conflict(
          "PAYMENT_ALREADY_SUBMITTED",
          "A payment is already waiting for review. Please wait for your teacher.",
        );
      }

      const parsed = paymentUploadSchema.safeParse(req.body || {});
      if (!parsed.success) {
        throw badRequest("VALIDATION_ERROR", "Enter the amount you paid.", {
          amount: "Enter a valid amount.",
        });
      }

      const detected = assertUpload(req.file, RECEIPT_RULES);
      const objectPath = buildAssetPath(
        "receipt",
        user.academyId,
        detected.ext,
      );

      await storage.upload(
        BUCKETS.receipts,
        objectPath,
        req.file.buffer,
        detected.mime,
      );

      const asset = await Asset.create({
        academyId: user.academyId,
        ownerId: user._id,
        bucket: BUCKETS.receipts,
        path: objectPath,
        originalName: req.file.originalname || `receipt.${detected.ext}`,
        mime: detected.mime,
        size: req.file.size,
        kind: "receipt",
      });

      const payment = await PaymentSubmission.create({
        academyId: user.academyId,
        enrollmentId: enrollment._id,
        studentId: user._id,
        courseId: enrollment.courseId._id,
        amount: parsed.data.amount,
        reference: parsed.data.reference || "",
        assetId: asset._id,
        status: "submitted",
      });

      // Conditional update: only move to submitted from a non-submitted state.
      await Enrollment.updateOne(
        { _id: enrollment._id, paymentStatus: { $ne: "submitted" } },
        { $set: { paymentStatus: "submitted" } },
      );

      const updated = await Enrollment.findById(enrollment._id);

      await audit(req, {
        action: "payment.submitted",
        entityType: "PaymentSubmission",
        entityId: payment._id,
        meta: { enrollmentId: String(enrollment._id), amount: payment.amount },
      });

      res.status(201).json({
        payment: paymentView(payment),
        enrollment: {
          id: String(updated._id),
          status: updated.status,
          paymentStatus: updated.paymentStatus,
        },
      });
    } catch (error) {
      next(error);
    }
  }),
);

export default router;
