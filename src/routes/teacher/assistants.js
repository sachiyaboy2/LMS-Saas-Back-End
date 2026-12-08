import { withCapacity } from "../../services/planLimits.js";
import { Router } from "express";
import { User } from "../../models/index.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import {
  assistantCreateSchema,
  assistantPatchSchema,
  assistantPasswordSchema,
  idParam,
} from "../../utils/schemas.js";
import { conflict, notFound } from "../../utils/errors.js";
import { hashPassword } from "../../services/password.js";
import { audit } from "../../services/audit.js";
import { iso } from "../../utils/dates.js";

const router = Router();

const view = (user) => ({
  id: String(user._id),
  name: user.name,
  email: user.email,
  role: user.role,
  status: user.status,
  createdAt: iso(user.createdAt),
  lastLoginAt: iso(user.lastLoginAt),
});

async function findAssistant(req, id) {
  const assistant = await User.findOne({
    _id: id,
    academyId: req.user.academyId,
    role: "assistant",
    removedAt: null,
  });
  if (!assistant)
    throw notFound("ASSISTANT_NOT_FOUND", "That assistant does not exist.");
  return assistant;
}

router.get("/", async (req, res, next) => {
  try {
    const assistants = await User.find({
      academyId: req.user.academyId,
      role: "assistant",
      removedAt: null,
    }).sort({ createdAt: -1 });
    res.json(assistants.map(view));
  } catch (error) {
    next(error);
  }
});

router.post(
  "/",
  validateBody(assistantCreateSchema),
  async (req, res, next) => {
    try {
      const { name, email, password } = req.body;

      const existing = await User.findOne({ email }).select("_id");
      if (existing) {
        throw conflict(
          "EMAIL_ALREADY_EXISTS",
          "That email is already registered.",
          {
            email: "That email is already registered.",
          },
        );
      }

      const passwordHash = await hashPassword(password);
      const assistant = await withCapacity(
        req.user.academyId,
        "maxAssistants",
        () =>
          User.create({
            name,
            email,
            passwordHash,
            role: "assistant",
            academyId: req.user.academyId,
            status: "active",
          }),
      );

      await audit(req, {
        action: "assistant.created",
        entityType: "User",
        entityId: assistant._id,
        meta: {},
      });

      res.status(201).json(view(assistant));
    } catch (error) {
      next(error);
    }
  },
);

/** Disabling bumps sessionVersion, so existing sessions stop working at once. */
router.patch(
  "/:id",
  validateParams(idParam),
  validateBody(assistantPatchSchema),
  async (req, res, next) => {
    try {
      const assistant = await findAssistant(req, req.validatedParams.id);
      const before = assistant.status;

      const save = async () => {
        const changesEmail =
          req.body.email && req.body.email !== assistant.email;
        Object.assign(assistant, req.body);
        if (req.body.status === "disabled" || changesEmail)
          assistant.sessionVersion += 1;
        return assistant.save();
      };
      if (before !== "active" && req.body.status === "active") {
        await withCapacity(req.user.academyId, "maxAssistants", save);
      } else await save();

      await audit(req, {
        action:
          req.body.status && before !== req.body.status
            ? `assistant.${req.body.status}`
            : "assistant.updated",
        entityType: "User",
        entityId: assistant._id,
        meta: { from: before, to: req.body.status },
      });

      res.json(view(assistant));
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/:id/reset-password",
  validateParams(idParam),
  validateBody(assistantPasswordSchema),
  async (req, res, next) => {
    try {
      const assistant = await findAssistant(req, req.validatedParams.id);

      assistant.passwordHash = await hashPassword(req.body.password);
      assistant.sessionVersion += 1;
      await assistant.save();

      await audit(req, {
        action: "assistant.password.reset",
        entityType: "User",
        entityId: assistant._id,
        meta: {},
      });

      res.json({ ok: true, id: String(assistant._id) });
    } catch (error) {
      next(error);
    }
  },
);

router.delete("/:id", validateParams(idParam), async (req, res, next) => {
  try {
    const assistant = await findAssistant(req, req.validatedParams.id);
    assistant.removedAt = new Date();
    assistant.status = "disabled";
    assistant.sessionVersion += 1;
    await assistant.save();
    await audit(req, {
      action: "assistant.removed",
      entityType: "User",
      entityId: assistant._id,
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

export default router;
