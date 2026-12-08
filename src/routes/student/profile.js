import { Router } from "express";
import { validateBody } from "../../middleware/validate.js";
import { studentProfilePatchSchema } from "../../utils/schemas.js";
import { badRequest } from "../../utils/errors.js";
import { buildSessionPayload, startSession } from "../../services/session.js";
import { audit } from "../../services/audit.js";
import { changeAccountPassword } from "../../services/accountPassword.js";

const router = Router();

/**
 * PATCH /api/student/profile
 * Only phone, school and password (with currentPassword). Exam, year, grade and
 * identity changes belong to the teacher. Role/status/academyId are never accepted.
 */
router.patch("/", validateBody(studentProfilePatchSchema), async (req, res, next) => {
  try {
    const { phone, school, password, currentPassword } = req.body;
    const user = req.user;

    if (!user.studentProfile) {
      throw badRequest("NOT_A_STUDENT", "This account has no student profile.");
    }

    if (phone !== undefined) {
      user.studentProfile.phone = phone;
      user.phone = phone;
    }
    if (school !== undefined) user.studentProfile.school = school;

    const account = password ? await changeAccountPassword(user, currentPassword, password) : null;

    await user.save();

    if (account) {
      await startSession(req, user.studentAccountId ? user : account, account);
    }

    await audit(req, {
      action: "student.profile.updated",
      entityType: "User",
      entityId: user._id,
      meta: { passwordChanged: Boolean(password) },
    });

    const payload = await buildSessionPayload(user, req.app.locals.storage);
    res.json(payload);
  } catch (error) {
    next(error);
  }
});

export default router;
