import { Router } from "express";
import { z } from "zod";
import { AccessRequest } from "../../models/AccessRequest.js";
import { academyMutation, withAcademyWriteLock } from "../../services/planLimits.js";
import { Course, Enrollment, Subscription, User } from "../../models/index.js";
import { requireOwner } from "../../middleware/auth.js";
import { evaluateLessonAccess, lockMessage } from "../../services/access.js";
import { courseFilterFor } from "../../services/studentData.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import { idParam, objectId } from "../../utils/schemas.js";
import { conflict, forbidden, notFound } from "../../utils/errors.js";
import { audit } from "../../services/audit.js";

const router = Router();
const requestSchema = z.object({
  studentId: objectId,
  courseId: objectId,
  reason: z.string().trim().min(3).max(1000),
});

async function eligible(req, { studentId, courseId }) {
  const academyId = req.user.academyId;
  const [student, course, subscription] = await Promise.all([
    User.findOne({
      _id: studentId,
      academyId,
      role: "student",
      status: "active",
      deletionPending: { $ne: true },
    }),
    Course.findOne({ _id: courseId, academyId }),
    Subscription.findOne({ academyId }),
  ]);
  if (!student || !course)
    throw notFound(
      "ACCESS_RECORD_NOT_FOUND",
      "Select a student and course from your academy.",
    );
  const catalogMatch = await Course.exists({
    _id: courseId,
    ...(await courseFilterFor(student)),
  });
  const check = evaluateLessonAccess({
    user: student,
    academy: req.academy,
    subscription,
    course,
    enrollment: { status: "approved" },
    sharedCourse: Boolean(catalogMatch),
  });
  if (!check.available)
    throw forbidden(check.reason, lockMessage(check.reason));
  return { student, course };
}

async function grant(req, { studentId, courseId, reason }) {
  await eligible(req, { studentId, courseId });
  const academyId = req.user.academyId;
  const condition = { academyId, studentId, courseId };
  let enrollment;
  try {
    enrollment = await Enrollment.findOneAndUpdate(
      { ...condition, status: { $nin: ["approved", "revoked"] } },
      {
        $set: {
          status: "approved",
          accessSource: "waiver",
          approvedAt: new Date(),
          approvedBy: req.user._id,
          rejectionReason: "",
        },
        $setOnInsert: { ...condition, paymentStatus: "none" },
      },
      { new: true, upsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    const approved = await Enrollment.findOne({
      ...condition,
      status: "approved",
    });
    if (!approved) {
      if (await Enrollment.exists({ ...condition, status: "revoked" })) {
        throw conflict("ACCESS_REVOKED", "Use Restore access in Enrollments & payments.");
      }
      throw error;
    }
    return approved;
  }
  await audit(req, {
    action: "enrollment.waiver.granted",
    entityType: "Enrollment",
    entityId: enrollment._id,
    meta: { reason },
  });
  return enrollment;
}

router.get("/", async (req, res) => {
  const filter = { academyId: req.user.academyId };
  if (req.user.role === "assistant") filter.requestedBy = req.user._id;
  const rows = await AccessRequest.find(filter)
    .sort({ status: 1, createdAt: -1 })
    .limit(100)
    .populate("studentId", "name")
    .populate("courseId", "title")
    .populate("requestedBy", "name");
  res.json(
    rows.map((item) => ({
      id: item.id,
      studentName: item.studentId?.name,
      courseTitle: item.courseId?.title,
      requestedBy: item.requestedBy?.name,
      reason: item.reason,
      status: item.status,
    })),
  );
});

router.post("/", validateBody(requestSchema), academyMutation(async (req, res) => {
  await eligible(req, req.body);
  const { studentId, courseId } = req.body;
  const academyId = req.user.academyId;
  if (
    await Enrollment.exists({
      academyId,
      studentId,
      courseId,
      status: "approved",
    })
  ) {
    throw conflict("ALREADY_ENROLLED", "This student already has access.");
  }
  try {
    const item = await AccessRequest.create({
      ...req.body,
      academyId,
      requestedBy: req.user._id,
    });
    res.status(201).json({ id: item.id, status: item.status });
  } catch (error) {
    if (error.code === 11000)
      throw conflict(
        "ACCESS_REQUEST_PENDING",
        "A teacher is already reviewing this request.",
      );
    throw error;
  }
}));

router.post(
  "/grant",
  requireOwner,
  validateBody(requestSchema),
  async (req, res) =>
    withAcademyWriteLock(req.user.academyId, async () => {
      const enrollment = await grant(req, req.body);
      await AccessRequest.updateMany(
        {
          academyId: req.user.academyId,
          studentId: req.body.studentId,
          courseId: req.body.courseId,
          status: "pending",
        },
        {
          status: "approved",
          reviewedAt: new Date(),
          reviewedBy: req.user._id,
        },
      );
      res.json({
        id: enrollment.id,
        status: enrollment.status,
        accessSource: enrollment.accessSource,
      });
    }),
);

router.post(
  "/:id/decision",
  requireOwner,
  validateParams(idParam),
  validateBody(
    z.object({
      decision: z.enum(["approved", "rejected"]),
    }),
  ),
  async (req, res) =>
    withAcademyWriteLock(req.user.academyId, async () => {
      const filter = {
        _id: req.validatedParams.id,
        academyId: req.user.academyId,
      };
      const item = await AccessRequest.findOne(filter);
      if (!item)
        throw notFound(
          "ACCESS_REQUEST_NOT_FOUND",
          "This request was not found.",
        );
      if (item.status !== "pending")
        throw conflict(
          "ACCESS_REQUEST_REVIEWED",
          "This request was already reviewed.",
        );
      if (req.body.decision === "approved") await grant(req, item);
      const result = await AccessRequest.findOneAndUpdate(
        { ...filter, status: "pending" },
        {
          status: req.body.decision,
          reviewedAt: new Date(),
          reviewedBy: req.user._id,
        },
        { new: true },
      );
      if (!result)
        throw conflict(
          "ACCESS_REQUEST_REVIEWED",
          "This request was already reviewed.",
        );
      res.json({ id: result.id, status: result.status });
    }),
);

export default router;
