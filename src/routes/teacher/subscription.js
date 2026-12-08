import { limitsFor, planFor } from "../../services/planLimits.js";
import { Router } from "express";
import { Subscription, User } from "../../models/index.js";
import { subscriptionIsActive } from "../../services/subscription.js";
import { iso } from "../../utils/dates.js";

const router = Router();

/**
 * GET /api/teacher/subscription
 * Always readable, even when expired, so the owner can see why they are blocked.
 */
router.get("/", async (req, res, next) => {
  try {
    const subscription = await Subscription.findOne({
      academyId: req.user.academyId,
    });

    if (!subscription) {
      return res.json({
        planName: null,
        annualPrice: 0,
        currency: "LKR",
        startsAt: null,
        expiresAt: null,
        status: "inactive",
        renewals: [],
      });
    }

    const plan = await planFor(subscription);
    const recorderIds = subscription.renewals
      .map((r) => r.recordedBy)
      .filter(Boolean);
    const recorders = await User.find({ _id: { $in: recorderIds } }).select(
      "name",
    );
    const nameById = new Map(recorders.map((u) => [String(u._id), u.name]));

    res.json({
      planName: plan?.name || subscription.planName,
      limits: limitsFor(plan || { name: subscription.planName }),
      annualPrice: subscription.annualPrice,
      currency: subscription.currency,
      startsAt: iso(subscription.startsAt),
      expiresAt: iso(subscription.expiresAt),
      status: subscriptionIsActive(subscription) ? "active" : "expired",
      renewals: subscription.renewals
        .slice()
        .sort((a, b) => new Date(b.recordedAt) - new Date(a.recordedAt))
        .map((renewal) => ({
          startsAt: iso(renewal.startsAt),
          expiresAt: iso(renewal.expiresAt),
          reference: renewal.reference || "",
          recordedByName: nameById.get(String(renewal.recordedBy)) || null,
          recordedAt: iso(renewal.recordedAt),
        })),
    });
  } catch (error) {
    next(error);
  }
});

export default router;
