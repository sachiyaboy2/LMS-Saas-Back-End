import { Router } from "express";
import {
  Academy,
  Subscription,
  User,
  Course,
  Plan,
} from "../../models/index.js";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../../middleware/validate.js";
import {
  subscriptionRenewSchema,
  suspensionPatchSchema,
  idParam,
  listQuerySchema,
} from "../../utils/schemas.js";
import { limitsFor, planFor } from "../../services/planLimits.js";
import { conflict, notFound } from "../../utils/errors.js";
import { subscriptionIsActive } from "../../services/subscription.js";
import { addOneYear, startOfTodayUtc, iso } from "../../utils/dates.js";
import { audit } from "../../services/audit.js";

const router = Router();

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function subscriptionSummary(subscription) {
  return {
    status: subscriptionIsActive(subscription)
      ? "active"
      : subscription
        ? "expired"
        : "inactive",
    startsAt: iso(subscription?.startsAt),
    expiresAt: iso(subscription?.expiresAt),
    planName: subscription?.planName || null,
    planId: subscription?.planId ? String(subscription.planId) : null,
    currency: subscription?.currency || "LKR",
    annualPrice: subscription?.annualPrice ?? 0,
  };
}

/** GET /api/admin/academies */
router.get("/", validateQuery(listQuerySchema), async (req, res, next) => {
  try {
    const { q, status } = req.validatedQuery;
    const filter = {};
    if (status) filter.applicationStatus = status;
    if (q) {
      const pattern = new RegExp(escapeRegex(q), "i");
      filter.$or = [{ name: pattern }, { slug: pattern }];
    }

    const academies = await Academy.find(filter).sort({ createdAt: -1 });
    const ids = academies.map((a) => a._id);

    const [
      subscriptions,
      owners,
      studentCounts,
      courseCounts,
      assistantCounts,
      plans,
    ] = await Promise.all([
      Subscription.find({ academyId: { $in: ids } }),
      User.find({
        _id: { $in: academies.map((a) => a.ownerId).filter(Boolean) },
      }).select("name email phone status lastLoginAt"),
      User.aggregate([
        { $match: { academyId: { $in: ids }, role: "student" } },
        { $group: { _id: "$academyId", count: { $sum: 1 } } },
      ]),
      Course.aggregate([
        { $match: { academyId: { $in: ids }, status: { $ne: "archived" } } },
        { $group: { _id: "$academyId", count: { $sum: 1 } } },
      ]),
      User.aggregate([
        {
          $match: {
            academyId: { $in: ids },
            role: "assistant",
            status: "active",
          },
        },
        { $group: { _id: "$academyId", count: { $sum: 1 } } },
      ]),
      Plan.find().sort({ createdAt: 1 }),
    ]);

    const subBy = new Map(subscriptions.map((s) => [String(s.academyId), s]));
    const ownerBy = new Map(owners.map((o) => [String(o._id), o]));
    const studentsBy = new Map(
      studentCounts.map((r) => [String(r._id), r.count]),
    );
    const coursesBy = new Map(
      courseCounts.map((r) => [String(r._id), r.count]),
    );

    const assistantsBy = new Map(
      assistantCounts.map((r) => [String(r._id), r.count]),
    );
    const planById = new Map(plans.map((p) => [p.id, p]));
    res.json(
      academies.map((academy) => {
        const subscription = subBy.get(String(academy._id));
        const plan = subscription?.planId
          ? planById.get(String(subscription.planId))
          : plans.find((p) => p.name === subscription?.planName);
        const owner = ownerBy.get(String(academy.ownerId));
        return {
          id: String(academy._id),
          name: academy.name,
          slug: academy.slug,
          applicationStatus: academy.applicationStatus,
          suspended: Boolean(academy.suspended),
          suspensionReason: academy.suspensionReason || "",
          subscription: {
            ...subscriptionSummary(subscription),
            planName: plan?.name || subscription?.planName || null,
          },
          limits: limitsFor(plan || { name: subscription?.planName }),
          assistantCount: assistantsBy.get(String(academy._id)) || 0,
          owner: ownerBy.get(String(academy.ownerId))
            ? {
                name: ownerBy.get(String(academy.ownerId)).name,
                email: owner.email,
                phone: owner.phone,
                status: owner.status,
                lastLoginAt: iso(owner.lastLoginAt),
              }
            : null,
          studentCount: studentsBy.get(String(academy._id)) || 0,
          courseCount: coursesBy.get(String(academy._id)) || 0,
          createdAt: iso(academy.createdAt),
        };
      }),
    );
  } catch (error) {
    next(error);
  }
});

/** GET /api/admin/academies/:id - counts and renewals, never student identities. */
router.get("/:id", validateParams(idParam), async (req, res, next) => {
  try {
    const academy = await Academy.findById(req.validatedParams.id);
    if (!academy)
      throw notFound("ACADEMY_NOT_FOUND", "That academy does not exist.");

    const [subscription, owner, studentCount, courseCount] = await Promise.all([
      Subscription.findOne({ academyId: academy._id }),
      User.findById(academy.ownerId).select("name email phone"),
      User.countDocuments({ academyId: academy._id, role: "student" }),
      Course.countDocuments({ academyId: academy._id }),
    ]);

    res.json({
      id: String(academy._id),
      name: academy.name,
      slug: academy.slug,
      applicationStatus: academy.applicationStatus,
      rejectionReason: academy.rejectionReason || "",
      suspended: Boolean(academy.suspended),
      suspensionReason: academy.suspensionReason || "",
      subjects: academy.subjects || [],
      branding: {
        tagline: academy.branding?.tagline || "",
        description: academy.branding?.description || "",
        primaryColor: academy.branding?.primaryColor || "#6D4AFF",
        contactEmail: academy.branding?.contactEmail || "",
        contactPhone: academy.branding?.contactPhone || "",
      },
      owner: owner
        ? { name: owner.name, email: owner.email, phone: owner.phone || "" }
        : null,
      subscription: subscriptionSummary(subscription),
      renewals: (subscription?.renewals || [])
        .slice()
        .sort((a, b) => new Date(b.recordedAt) - new Date(a.recordedAt))
        .map((renewal) => ({
          startsAt: iso(renewal.startsAt),
          expiresAt: iso(renewal.expiresAt),
          reference: renewal.reference || "",
          amount: renewal.amount ?? 0,
          recordedAt: iso(renewal.recordedAt),
        })),
      studentCount,
      courseCount,
      createdAt: iso(academy.createdAt),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/admin/academies/:id/subscription/renew
 * +1 calendar year from the current expiry when active, otherwise from today.
 * Feb 29 clamps to Feb 28. An Idempotency-Key makes a retry return the same
 * renewal. Renewing never clears a suspension.
 */
router.post(
  "/:id/subscription/renew",
  validateParams(idParam),
  validateBody(subscriptionRenewSchema),
  async (req, res, next) => {
    try {
      const academy = await Academy.findById(req.validatedParams.id);
      if (!academy)
        throw notFound("ACADEMY_NOT_FOUND", "That academy does not exist.");

      if (academy.onboarding && academy.applicationStatus !== "approved") {
        throw conflict("APPLICATION_AWAITING_REVIEW", "Approve the initial payment from Academy applications before renewing.");
      }
      const idempotencyKey = req.get("idempotency-key") || null;
      const { reference, planName, planId, annualPrice } = req.body;

      // Make sure a subscription document exists before the conditional update.
      await Subscription.updateOne(
        { academyId: academy._id },
        {
          $setOnInsert: {
            academyId: academy._id,
            currency: "LKR",
            renewals: [],
          },
        },
        { upsert: true },
      );

      let subscription = await Subscription.findOne({ academyId: academy._id });

      if (idempotencyKey) {
        const existing = subscription.renewals.find(
          (renewal) => renewal.idempotencyKey === idempotencyKey,
        );
        if (existing) {
          return res.json({
            duplicate: true,
            startsAt: iso(existing.startsAt),
            expiresAt: iso(existing.expiresAt),
            reference: existing.reference,
            subscription: subscriptionSummary(subscription),
          });
        }
      }

      const active = subscriptionIsActive(subscription);
      const startsAt = active
        ? new Date(subscription.expiresAt)
        : startOfTodayUtc();
      const expiresAt = addOneYear(startsAt);

      const plan = planId
        ? await Plan.findOne({ _id: planId, active: true })
        : planName
          ? await Plan.findOne({ name: planName, active: true })
          : await planFor(subscription);
      if (planId && !plan)
        throw notFound("PLAN_NOT_FOUND", "Select an active plan.");
      const isNewPlan = Boolean(planId || planName);

      const renewal = {
        startsAt,
        expiresAt,
        reference,
        amount:
          annualPrice ??
          (isNewPlan
            ? plan?.annualPrice
            : subscription.annualPrice || plan?.annualPrice) ??
          0,
        recordedBy: req.user._id,
        recordedAt: new Date(),
        idempotencyKey,
      };

      const condition = {
        academyId: academy._id,
        expiresAt: subscription.expiresAt,
      };
      if (idempotencyKey)
        condition["renewals.idempotencyKey"] = { $ne: idempotencyKey };

      const result = await Subscription.updateOne(condition, {
        $push: { renewals: renewal },
        $set: {
          startsAt: subscription.startsAt || startsAt,
          expiresAt,
          planId: isNewPlan
            ? plan?._id || null
            : subscription.planId || plan?._id || null,
          planName:
            plan?.name || planName || subscription.planName || "Academy Annual",
          currency:
            isNewPlan && plan ? plan.currency : subscription.currency || "LKR",
          annualPrice: renewal.amount,
        },
      });

      subscription = await Subscription.findOne({ academyId: academy._id });

      // A concurrent retry already recorded this key: return that renewal.
      if (result.modifiedCount === 0 && idempotencyKey) {
        const existing = subscription.renewals.find(
          (item) => item.idempotencyKey === idempotencyKey,
        );
        if (!existing)
          throw conflict(
            "RENEWAL_CHANGED",
            "Another renewal changed this subscription. Reload and retry.",
          );
        return res.json({
          duplicate: true,
          startsAt: iso(existing?.startsAt),
          expiresAt: iso(existing?.expiresAt),
          reference: existing?.reference,
          subscription: subscriptionSummary(subscription),
        });
      }

      if (!result.modifiedCount)
        throw conflict(
          "RENEWAL_CHANGED",
          "Another renewal changed this subscription. Reload and retry.",
        );
      await audit(req, {
        action: "subscription.renewed",
        entityType: "Academy",
        entityId: academy._id,
        academyId: academy._id,
        meta: { expiresAt: expiresAt.toISOString(), reference },
      });

      return res.json({
        duplicate: false,
        startsAt: iso(startsAt),
        expiresAt: iso(expiresAt),
        reference,
        subscription: subscriptionSummary(subscription),
      });
    } catch (error) {
      next(error);
    }
  },
);

/** PATCH /api/admin/academies/:id/suspension - reason always required. */
router.patch(
  "/:id/suspension",
  validateParams(idParam),
  validateBody(suspensionPatchSchema),
  async (req, res, next) => {
    try {
      const academy = await Academy.findById(req.validatedParams.id);
      if (!academy)
        throw notFound("ACADEMY_NOT_FOUND", "That academy does not exist.");

      academy.suspended = req.body.suspended;
      academy.suspensionReason = req.body.reason;
      await academy.save();

      await audit(req, {
        action: req.body.suspended
          ? "academy.suspended"
          : "academy.unsuspended",
        entityType: "Academy",
        entityId: academy._id,
        academyId: academy._id,
        meta: { reason: req.body.reason },
      });

      res.json({
        id: String(academy._id),
        suspended: academy.suspended,
        suspensionReason: academy.suspensionReason,
      });
    } catch (error) {
      next(error);
    }
  },
);

export default router;
