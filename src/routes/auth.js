import { Router } from "express";
import { z } from "zod";
import { Academy, User, getSettings } from "../models/index.js";
import { validateBody } from "../middleware/validate.js";
import { requireAuth, requireStudent } from "../middleware/auth.js";
import {
  registerTeacherSchema,
  registerStudentSchema,
  loginSchema,
  mePatchSchema,
  changePasswordSchema,
  academySlugSchema,
} from "../utils/schemas.js";
import { badRequest, conflict, forbidden, notFound, unauthorized } from "../utils/errors.js";
import { hashPassword, verifyPassword } from "../services/password.js";
import {
  normalizeSlug,
  validateSlugShape,
  assertSlugAvailable,
} from "../services/slug.js";
import {
  buildSessionPayload,
  startSession,
  destroySession,
  touchLogin,
} from "../services/session.js";
import { audit } from "../services/audit.js";
import { academyAcceptingStudents, createStudentMembership, membershipFilter } from "../services/studentAcademies.js";
import { changeAccountPassword } from "../services/accountPassword.js";
import { onboardingQuote } from "../services/academyOnboarding.js";

const router = Router();

/**
 * POST /api/auth/register/teacher
 * Creates a pending academy and a pending owner. Never creates a session.
 */
router.post("/auth/register/teacher", async (req, res, next) => {
  try {
    const body = req.body || {};

    const parsed = registerTeacherSchema.safeParse(body);
    if (!parsed.success) {
      const fields = {};
      for (const issue of parsed.error.issues) {
        const key = (issue.path || []).join(".") || "_";
        if (!fields[key]) fields[key] = issue.message;
      }
      throw badRequest("VALIDATION_ERROR", "Please check the highlighted fields.", fields);
    }

    const data = parsed.data;
    const slug = normalizeSlug(data.slug);

    validateSlugShape(slug);
    await assertSlugAvailable(slug);

    const existing = await User.findOne({ email: data.email }).select("_id");
    if (existing) {
      throw conflict("EMAIL_ALREADY_EXISTS", "That email is already registered.", {
        email: "That email is already registered.",
      });
    }

    const onboarding = await onboardingQuote(data.plan);
    const passwordHash = await hashPassword(data.password);
    const academy = new Academy({
      name: data.academyName,
      slug,
      applicationStatus: "pending",
      onboarding,
      subjects: data.subjects,
      branding: {
        description: data.description || "",
        contactEmail: data.email,
        contactPhone: data.phone,
      },
    });
    const owner = new User({
      name: data.name,
      email: data.email,
      passwordHash,
      phone: data.phone,
      role: "owner",
      academyId: academy._id,
      status: "pending",
    });
    academy.ownerId = owner._id;

    try {
      await academy.save();
    } catch (error) {
      if (error?.code === 11000) {
        throw conflict("SLUG_ALREADY_EXISTS", "That academy address is already taken.", {
          slug: "That academy address is already taken.",
        });
      }
      throw error;
    }

    try {
      await owner.save();
    } catch (error) {
      // Do not leave an orphan academy behind.
      await Academy.deleteOne({ _id: academy._id });
      if (error?.code === 11000) {
        throw conflict("EMAIL_ALREADY_EXISTS", "That email is already registered.", {
          email: "That email is already registered.",
        });
      }
      throw error;
    }

    await audit(req, {
      action: "academy.application.started",
      entityType: "Academy",
      entityId: academy._id,
      academyId: academy._id,
      meta: { slug },
    });

    res.status(201).json({
      message: "Your academy account is ready. Sign in to complete the application.",
      academyStatus: "pending",
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/auth/register/student
 * Role, status and academyId from the client are ignored: the Zod schema
 * strips them, and the academy is resolved from the slug only.
 */
function studentRegistration(joining) {
  return async (req, res) => {
    const settings = await getSettings();
    const schema = registerStudentSchema({
      min: settings.examYearMin,
      max: settings.examYearMax,
      joining,
    });

    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      const fields = {};
      for (const issue of parsed.error.issues) {
        const key = (issue.path || []).join(".") || "_";
        if (!fields[key]) fields[key] = issue.message;
      }
      throw badRequest("VALIDATION_ERROR", "Please check the highlighted fields.", fields);
    }

    const data = parsed.data;

    const academy = await academyAcceptingStudents(normalizeSlug(data.academySlug));
    const credentials = joining
      ? { account: req.studentAccount || req.user, activeMembershipId: req.user._id }
      : { passwordHash: await hashPassword(data.password) };
    await createStudentMembership(academy, data, credentials);

    res.status(201).json({
      message: "Registration received. Your teacher must approve your account before you can enroll.",
      approvalStatus: "pending",
    });
  };
}

router.post("/auth/register/student", studentRegistration(false));
router.post("/auth/register/membership", requireStudent, studentRegistration(true));

router.get("/student/academies", requireStudent, async (req, res) => {
  const filter = membershipFilter(req.studentAccount?._id || req.user._id);
  const memberships = await User.find({ ...filter, status: { $ne: "disabled" } })
    .select("academyId studentProfile.approvalStatus studentProfile.accessExpiresAt")
    .populate("academyId", "name slug applicationStatus suspended")
    .sort("createdAt");
  res.json(memberships.filter((item) => item.academyId).map((item) => ({
    id: String(item.academyId._id),
    name: item.academyId.name,
    slug: item.academyId.slug,
    current: item._id.equals(req.user._id),
    approvalStatus: item.studentProfile?.approvalStatus || "pending",
    accessExpiresAt: item.studentProfile?.accessExpiresAt || null,
    suspended: item.academyId.suspended || item.academyId.applicationStatus !== "approved",
  })));
});

router.post("/student/academies/switch", requireStudent,
  validateBody(z.object({ academySlug: academySlugSchema })), async (req, res) => {
    const account = req.studentAccount || req.user;
    const academy = await Academy.findOne({ slug: req.body.academySlug }).select("_id");
    const membership = academy && await User.findOne({
      ...membershipFilter(account._id),
      academyId: academy._id,
      status: { $ne: "disabled" },
    });
    if (!membership) throw notFound("MEMBERSHIP_NOT_FOUND", "You do not have a membership in that academy.");
    const payload = await buildSessionPayload(membership, req.app.locals.storage);
    await startSession(req, membership, account);
    res.json(payload);
  },
);

function requireCurrentAcademy(req, _res, next) {
  const expected = req.get("X-Zavlea-Academy");
  if (req.user?.role === "student" && expected && expected !== String(req.user.academyId)) {
    return next(conflict("ACADEMY_CHANGED", "Your active academy changed in another tab. Reload this page to continue."));
  }
  return next();
}

router.use("/student", requireCurrentAcademy);

/**
 * POST /api/auth/login
 * Pending, rejected and suspended users may sign in to see their status.
 * Disabled accounts and stale session versions are refused by the session loader.
 */
router.post("/auth/login", async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body || {});
    if (!parsed.success) {
      throw badRequest("VALIDATION_ERROR", "Enter your email and password.", {
        email: "Enter a valid email address.",
      });
    }

    const { email, password, academySlug } = parsed.data;
    const account = await User.findOne({ email, studentAccountId: null }).select("+passwordHash");

    if (!account || !(await verifyPassword(password, account.passwordHash))) {
      throw unauthorized("INVALID_CREDENTIALS", "Email or password is incorrect.");
    }

    if (account.status === "disabled") {
      throw unauthorized("ACCOUNT_DISABLED", "This account has been disabled.");
    }

    let user = account;
    if (account.role === "student" && !academySlug && (!account.academyId || account.deletionPending)) {
      user = await User.findOne({ ...membershipFilter(account._id), status: { $ne: "disabled" } }).sort("createdAt");
      if (!user) throw unauthorized("ACCOUNT_DISABLED", "No active academy membership is available.");
    } else if (academySlug) {
      const academy = await Academy.findOne({ slug: academySlug }).select("_id");
      if (!academy) throw forbidden("ACADEMY_LOGIN_MISMATCH", "This account is not registered with that academy.");
      if (account.role === "student") {
        user = await User.findOne({
          ...membershipFilter(account._id), academyId: academy._id, status: { $ne: "disabled" },
        });
      } else if (!account.academyId?.equals(academy._id)) user = null;
      if (!user) throw forbidden("ACADEMY_LOGIN_MISMATCH", "This account is not registered with that academy.");
    }

    const payload = await buildSessionPayload(user, req.app.locals.storage);
    await touchLogin(user);
    await startSession(req, user, account);
    res.json(payload);
  } catch (error) {
    next(error);
  }
});

router.post("/auth/logout", async (req, res, next) => {
  try {
    await destroySession(req);
    res.clearCookie("zavlea.sid", {
      path: "/", httpOnly: true, sameSite: "lax", secure: req.app.locals.config.isProduction,
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const payload = await buildSessionPayload(req.user, req.app.locals.storage);
    res.json(payload);
  } catch (error) {
    next(error);
  }
});

/**
 * PATCH /api/me
 * Account settings. The schema only accepts name and phone, so role, email,
 * academyId and status can never be changed here.
 */
router.patch("/me", requireAuth, requireCurrentAcademy, validateBody(mePatchSchema), async (req, res, next) => {
  try {
    const { name, phone } = req.body;
    const user = req.user;

    user.name = name;
    if (phone !== undefined) {
      user.phone = phone;
      // Keep the student profile phone in step with the account phone.
      if (user.role === "student" && user.studentProfile) {
        user.studentProfile.phone = phone;
      }
    }
    await user.save();

    await audit(req, {
      action: "account.profile.updated",
      entityType: "User",
      entityId: user._id,
      meta: { fields: phone !== undefined ? ["name", "phone"] : ["name"] },
    });

    const payload = await buildSessionPayload(user, req.app.locals.storage);
    res.json(payload);
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/auth/change-password
 * Verifies the current password, bumps sessionVersion (so other sessions die)
 * and regenerates THIS session so the user stays signed in.
 */
router.post(
  "/auth/change-password",
  requireAuth,
  requireCurrentAcademy,
  validateBody(changePasswordSchema),
  async (req, res, next) => {
    try {
      const { currentPassword, newPassword } = req.body;

      const account = await changeAccountPassword(req.user, currentPassword, newPassword);
      await startSession(req, req.user.studentAccountId ? req.user : account, account);

      await audit(req, {
        action: "account.password.changed",
        entityType: "User",
        entityId: req.user._id,
        meta: {},
      });

      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  }
);

export default router;
