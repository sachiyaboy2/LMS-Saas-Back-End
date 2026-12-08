import { Router } from "express";
import { limitsFor } from "../../services/planLimits.js";
import { Plan, Subscription } from "../../models/index.js";
import { validateBody, validateParams } from "../../middleware/validate.js";
import {
  planCreateSchema,
  planPatchSchema,
  idParam,
} from "../../utils/schemas.js";
import { conflict, notFound } from "../../utils/errors.js";
import { planView } from "../../services/serialize.js";
import { audit } from "../../services/audit.js";

const router = Router();

router.get("/", async (_req, res, next) => {
  try {
    const plans = await Plan.find().sort({ annualPrice: 1 });
    res.json(plans.map(planView));
  } catch (error) {
    next(error);
  }
});

router.post("/", validateBody(planCreateSchema), async (req, res, next) => {
  try {
    if (await Plan.exists({ name: req.body.name }))
      throw conflict(
        "PLAN_NAME_EXISTS",
        "A plan with this name already exists.",
      );
    const plan = await Plan.create(req.body);
    await audit(req, {
      action: "plan.created",
      entityType: "Plan",
      entityId: plan._id,
      academyId: null,
      meta: { name: plan.name },
    });
    res.status(201).json(planView(plan));
  } catch (error) {
    next(error);
  }
});

router.patch(
  "/:id",
  validateParams(idParam),
  validateBody(planPatchSchema),
  async (req, res, next) => {
    try {
      const plan = await Plan.findById(req.validatedParams.id);
      if (!plan) throw notFound("PLAN_NOT_FOUND", "That plan does not exist.");

      if (req.body.name && req.body.name !== plan.name) {
        if (await Plan.exists({ name: req.body.name }))
          throw conflict(
            "PLAN_NAME_EXISTS",
            "A plan with this name already exists.",
          );
        await Subscription.updateMany(
          { planId: null, planName: plan.name },
          { $set: { planId: plan._id } },
        );
        Object.assign(plan, limitsFor(plan));
      }
      const pricingChanged = ["annualPrice", "currency"].some((key) =>
        req.body[key] !== undefined && req.body[key] !== plan[key],
      );
      Object.assign(plan, req.body);
      await plan.save();

      await audit(req, {
        action: pricingChanged ? "plan.pricing.updated" : "plan.updated",
        entityType: "Plan",
        entityId: plan._id,
        academyId: null,
        meta: { fields: Object.keys(req.body) },
      });

      res.json(planView(plan));
    } catch (error) {
      next(error);
    }
  },
);

export default router;
