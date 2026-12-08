import { z } from "zod";
import { requireOwner } from "../../middleware/auth.js";
import { Router } from "express";
import { User } from "../../models/index.js";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../../middleware/validate.js";
import {
  studentApprovalSchema,
  studentAcademicsSchema,
  idParam,
  listQuerySchema,
} from "../../utils/schemas.js";
import { badRequest, notFound } from "../../utils/errors.js";
import { studentListItem, studentDetail } from "../../services/serialize.js";
import { audit } from "../../services/audit.js";
import { deleteStudent } from "../../services/permanentDelete.js";

const router = Router();
router.delete("/:id", requireOwner, validateParams(idParam), async (req, res) => {
  await deleteStudent(req.user.academyId, req.validatedParams.id, req.app.locals.storage);
  res.json({ ok: true });
});

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function findStudent(req, id) {
  // Loaded server-side only so the masked form can be computed. The serializer
  // never emits the raw number except on the single-student route below.
  const student = await User.findOne({
    _id: id,
    academyId: req.user.academyId,
    role: "student",
  }).select("+studentProfile.identityNumber");
  if (!student)
    throw notFound("STUDENT_NOT_FOUND", "That student does not exist.");
  return student;
}

/** GET /api/teacher/students - never returns identityNumber. */
router.get("/", validateQuery(listQuerySchema), async (req, res, next) => {
  try {
    const { q, status } = req.validatedQuery;
    const filter = { academyId: req.user.academyId, role: "student" };
    if (status) filter["studentProfile.approvalStatus"] = status;
    if (q) {
      const pattern = new RegExp(escapeRegex(q), "i");
      filter.$or = [
        { name: pattern },
        { email: pattern },
        { "studentProfile.school": pattern },
      ];
    }

    const students = await User.find(filter)
      .select("+studentProfile.identityNumber")
      .sort({ createdAt: -1 });
    res.json(students.map(studentListItem));
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/teacher/students/:id
 * Owner only (the router enforces it). The ONLY endpoint that may return
 * identityNumber.
 */
router.get(
  "/:id",
  requireOwner,
  validateParams(idParam),
  async (req, res, next) => {
    try {
      const student = await User.findOne({
        _id: req.validatedParams.id,
        academyId: req.user.academyId,
        role: "student",
      }).select("+studentProfile.identityNumber");

      if (!student)
        throw notFound("STUDENT_NOT_FOUND", "That student does not exist.");

      res.json(studentDetail(student));
    } catch (error) {
      next(error);
    }
  },
);

/** PATCH /api/teacher/students/:id/approval */
router.patch(
  "/:id/approval",
  validateParams(idParam),
  validateBody(studentApprovalSchema),
  async (req, res, next) => {
    try {
      const student = await findStudent(req, req.validatedParams.id);
      const { status, reason } = req.body;
      const before = student.studentProfile.approvalStatus;

      student.studentProfile.approvalStatus = status;
      student.studentProfile.rejectionReason =
        status === "rejected" ? reason || "" : "";
      if (status === "approved" && !student.studentProfile.accessExpiresAt) {
        student.studentProfile.accessExpiresAt = new Date(
          Date.UTC(student.studentProfile.examYear + 2, 0, 1),
        );
      }
      await student.save();

      await audit(req, {
        action: `student.approval.${status}`,
        entityType: "User",
        entityId: student._id,
        meta: { from: before, to: status },
      });

      res.json(studentListItem(student));
    } catch (error) {
      next(error);
    }
  },
);

/** PATCH /api/teacher/students/:id/academics */
router.patch(
  "/:id/academics",
  requireOwner,
  validateParams(idParam),
  validateBody(studentAcademicsSchema),
  async (req, res, next) => {
    try {
      const student = await findStudent(req, req.validatedParams.id);
      const profile = student.studentProfile;
      const { exam, examYear, grade, allowedGrades, accessExpiresAt } =
        req.body;

      const nextExam = exam ?? profile.exam;
      const nextGrade = grade ?? profile.grade;
      if (nextExam === "AL" && profile.exam !== "AL" && !profile.identityNumber)
        throw badRequest(
          "IDENTITY_REQUIRED",
          "Save an identity number before changing the examination to A/L.",
        );
      const validGrades = nextExam === "AL" ? [12, 13] : [10, 11];
      if (allowedGrades?.some((value) => !validGrades.includes(value)))
        throw badRequest(
          "GRADE_EXAM_MISMATCH",
          "Extra grades must match the examination.",
        );

      // Validate the combination AFTER merging, not just the submitted fields.
      if (nextExam === "AL" && ![12, 13].includes(nextGrade)) {
        throw badRequest(
          "GRADE_EXAM_MISMATCH",
          "A/L requires Grade 12 or 13.",
          {
            grade: "A/L requires Grade 12 or 13.",
          },
        );
      }
      if (nextExam === "OL" && ![10, 11].includes(nextGrade)) {
        throw badRequest(
          "GRADE_EXAM_MISMATCH",
          "O/L requires Grade 10 or 11.",
          {
            grade: "O/L requires Grade 10 or 11.",
          },
        );
      }

      const before = {
        exam: profile.exam,
        examYear: profile.examYear,
        grade: profile.grade,
        allowedGrades: [...(profile.allowedGrades || [])],
        accessExpiresAt: profile.accessExpiresAt,
      };

      if (exam !== undefined) profile.exam = exam;
      if (examYear !== undefined) profile.examYear = examYear;
      if (grade !== undefined) profile.grade = grade;
      if (allowedGrades !== undefined) profile.allowedGrades = allowedGrades;
      if (accessExpiresAt !== undefined) {
        profile.accessExpiresAt = accessExpiresAt
          ? new Date(accessExpiresAt)
          : null;
      }

      await student.save();

      await audit(req, {
        action: "student.academics.updated",
        entityType: "User",
        entityId: student._id,
        meta: {
          grade: { from: before.grade, to: profile.grade },
          allowedGrades: profile.allowedGrades,
          accessExpiresAt: profile.accessExpiresAt,
        },
      });

      res.json(studentListItem(student));
    } catch (error) {
      next(error);
    }
  },
);

const detailsSchema = z.object({
  name: z.string().trim().min(2).max(150),
  phone: z.string().trim().min(7).max(25),
  school: z.string().trim().min(1).max(200),
});

router.patch(
  "/:id/details",
  validateParams(idParam),
  validateBody(detailsSchema),
  async (req, res) => {
    const student = await findStudent(req, req.validatedParams.id);
    student.name = req.body.name;
    student.phone = req.body.phone;
    student.studentProfile.phone = req.body.phone;
    student.studentProfile.school = req.body.school;
    await student.save();
    res.json(studentListItem(student));
  },
);

const identitySchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254).optional(),
  identityNumber: z.string().trim().max(40),
  ageAtRegistration: z.coerce.number().int().min(5).max(100),
});

router.patch(
  "/:id/identity",
  requireOwner,
  validateParams(idParam),
  validateBody(identitySchema),
  async (req, res) => {
    const student = await findStudent(req, req.validatedParams.id);
    if (student.studentProfile.exam === "AL" && !req.body.identityNumber) {
      throw badRequest(
        "IDENTITY_REQUIRED",
        "A/L students need an identity number.",
      );
    }
    if (req.body.email && student.email !== req.body.email) {
      throw badRequest("SIGN_IN_EMAIL_READ_ONLY", "The student uses this sign-in email across their academies.");
    }
    student.studentProfile.identityNumber = req.body.identityNumber;
    student.studentProfile.ageAtRegistration = req.body.ageAtRegistration;
    await student.save();
    res.json(studentListItem(student));
  },
);

export default router;
