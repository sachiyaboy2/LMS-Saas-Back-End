import { Router } from "express";
import { Academy, Plan, Subscription, getSettings } from "../models/index.js";
import { isDbReady, dbState } from "../db.js";
import { notFound } from "../utils/errors.js";
import { subscriptionIsActive } from "../services/subscription.js";
import { academyPublicCard, academyPublicPage, planView } from "../services/serialize.js";
import { resolveLogoUrl } from "../services/branding.js";

const router = Router();

/** Process alive. No dependencies checked. */
router.get("/health", (_req, res) => {
  res.json({ ok: true });
});

/** Dependencies ready. 503 with a stable code when the database is down. */
router.get("/ready", (req, res) => {
  const storage = req.app.locals.storage;
  if (!isDbReady()) {
    return res.status(503).json({
      error: { code: "NOT_READY", message: "The database is not connected." },
    });
  }
  return res.json({ ok: true, db: dbState(), storage: storage?.mode || "unknown" });
});

/** Only approved, non-suspended academies on a live subscription. */
router.get("/public/academies", async (req, res, next) => {
  try {
    const storage = req.app.locals.storage;
    const academies = await Academy.find({ applicationStatus: "approved", suspended: false }).sort({
      name: 1,
    });

    const subscriptions = await Subscription.find({
      academyId: { $in: academies.map((a) => a._id) },
    });
    const byAcademy = new Map(subscriptions.map((s) => [String(s.academyId), s]));

    const live = academies.filter((academy) =>
      subscriptionIsActive(byAcademy.get(String(academy._id)))
    );

    const cards = await Promise.all(
      live.map(async (academy) =>
        academyPublicCard(academy, { logoUrl: await resolveLogoUrl(academy, storage) })
      )
    );

    res.json(cards);
  } catch (error) {
    next(error);
  }
});

router.get("/public/academies/:slug", async (req, res, next) => {
  try {
    const storage = req.app.locals.storage;
    const academy = await Academy.findOne({ slug: String(req.params.slug).toLowerCase() });

    // Pending, rejected and unknown academies are indistinguishable from outside.
    if (!academy || academy.applicationStatus !== "approved") {
      throw notFound("ACADEMY_NOT_FOUND", "That academy does not exist.");
    }

    const subscription = await Subscription.findOne({ academyId: academy._id });

    if (academy.suspended || !subscriptionIsActive(subscription)) {
      return res.json({
        available: false,
        message: "This academy is not accepting visitors right now. Please contact them directly.",
      });
    }

    const [logoUrl, settings] = await Promise.all([resolveLogoUrl(academy, storage), getSettings()]);
    return res.json({
      available: true,
      ...academyPublicPage(academy, { logoUrl }),
      registration: { examYearMin: settings.examYearMin, examYearMax: settings.examYearMax },
    });
  } catch (error) {
    next(error);
  }
});

router.get("/public/plans", async (_req, res, next) => {
  try {
    const plans = await Plan.find({ active: true }).sort({ annualPrice: 1 });
    res.json(plans.map(planView));
  } catch (error) {
    next(error);
  }
});

router.get("/public/academy-checkout", async (_req, res) => {
  const [plans, settings] = await Promise.all([
    Plan.find({ active: true }).sort({ annualPrice: 1 }),
    getSettings(),
  ]);
  res.json({
    plans: plans.map(planView),
    paidCheckoutAvailable: Boolean(settings.subscriptionPaymentInstructions?.trim()),
    ...publicSupport(settings),
  });
});

function publicSupport(settings) {
  return {
    supportEmail: settings.supportEmail?.endsWith(".local") ? "" : settings.supportEmail || "",
    supportWhatsApp: settings.supportWhatsApp || "",
  };
}

router.get("/public/support", async (_req, res) => {
  res.json(publicSupport(await getSettings()));
});

export default router;
