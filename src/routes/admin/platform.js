import { Router } from "express";
import { AuditEvent, getSettings } from "../../models/index.js";
import { validateBody } from "../../middleware/validate.js";
import { settingsPatchSchema } from "../../utils/schemas.js";
import { audit } from "../../services/audit.js";
import { badRequest } from "../../utils/errors.js";

export const auditRouter = Router();

/** GET /api/admin/audit?limit= - platform audit. No identities, no receipt content. */
auditRouter.get("/", async (req, res, next) => {
  try {
    const requested = Number.parseInt(req.query.limit, 10);
    const limit = Number.isFinite(requested)
      ? Math.min(Math.max(requested, 1), 100)
      : 100;

    const events = await AuditEvent.find({
      action: { $in: [
        "subscription.payment.submitted", "subscription.payment.correction_requested",
        "subscription.activated", "subscription.renewed", "plan.created", "plan.pricing.updated",
      ] },
    })
      .select("action entityType actorRole createdAt")
      .sort({ createdAt: -1 })
      .limit(limit);
    res.json(
      events.map((event) => ({
        id: event.id,
        action: event.action,
        entityType: event.entityType,
        actorRole: event.actorRole,
        createdAt: event.createdAt,
      })),
    );
  } catch (error) {
    next(error);
  }
});

export const settingsRouter = Router();

const view = (settings) => ({
  platformName: settings.platformName,
  supportEmail: settings.supportEmail,
  supportWhatsApp: settings.supportWhatsApp || "",
  defaultCurrency: settings.defaultCurrency,
  examYearMin: settings.examYearMin,
  examYearMax: settings.examYearMax,
  retentionNote: settings.retentionNote,
  subscriptionPaymentInstructions: settings.subscriptionPaymentInstructions || "",
});

settingsRouter.get("/", async (_req, res, next) => {
  try {
    res.json(view(await getSettings()));
  } catch (error) {
    next(error);
  }
});

settingsRouter.patch(
  "/",
  validateBody(settingsPatchSchema),
  async (req, res, next) => {
    try {
      const settings = await getSettings();
      Object.assign(settings, req.body);
      if (settings.examYearMin > settings.examYearMax) {
        throw badRequest("EXAM_YEAR_RANGE_INVALID", "The earliest exam year must be the same as or before the latest year.", {
          examYearMax: "Enter a year on or after the earliest year.",
        });
      }
      await settings.save();

      await audit(req, {
        action: "settings.updated",
        entityType: "Setting",
        entityId: settings._id,
        academyId: null,
        meta: { fields: Object.keys(req.body) },
      });

      res.json(view(settings));
    } catch (error) {
      next(error);
    }
  },
);

export default { auditRouter, settingsRouter };
