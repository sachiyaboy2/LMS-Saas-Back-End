import { Router } from "express";
import { Academy, User } from "../../models/index.js";
import { validateBody, validateParams, validateQuery } from "../../middleware/validate.js";
import { applicationDecisionSchema, idParam, listQuerySchema } from "../../utils/schemas.js";
import { conflict, notFound } from "../../utils/errors.js";
import { audit } from "../../services/audit.js";
import { iso } from "../../utils/dates.js";
import { onboardingView, reviewOnboarding } from "../../services/academyOnboarding.js";
import { withAcademyWriteLock } from "../../services/planLimits.js";
import { BUCKETS } from "../../services/storage.js";
import { deleteRejectedAcademy } from "../../services/permanentDelete.js";

const router = Router();

router.delete("/:id", validateParams(idParam), async (req, res) => {
  await deleteRejectedAcademy(req.validatedParams.id, req.app.locals.storage);
  res.json({ ok: true });
});

router.get("/", validateQuery(listQuerySchema), async (req, res) => {
  const academies = await Academy.find({ applicationStatus: req.validatedQuery.status || "pending" })
    .sort({ createdAt: -1 });
  const owners = await User.find({ _id: { $in: academies.map((academy) => academy.ownerId).filter(Boolean) } })
    .select("name email phone");
  const ownersById = new Map(owners.map((owner) => [owner.id, owner]));
  if ((req.validatedQuery.status || "pending") === "pending") {
    const reviewable = (academy) => !academy.onboarding ||
      ["pending_review", "activating"].includes(academy.onboarding.status);
    academies.sort((left, right) => Number(reviewable(right)) - Number(reviewable(left)));
  }

  res.json(academies.map((academy) => {
    const owner = ownersById.get(String(academy.ownerId));
    return {
      id: academy.id,
      name: academy.name,
      slug: academy.slug,
      applicationStatus: academy.applicationStatus,
      rejectionReason: academy.rejectionReason || "",
      subjects: academy.subjects || [],
      description: academy.branding?.description || "",
      owner: owner ? { id: owner.id, name: owner.name, email: owner.email, phone: owner.phone || "" } : null,
      createdAt: iso(academy.createdAt),
      checkout: onboardingView(academy, { reviewer: true }),
    };
  }));
});

router.get("/:id/receipt", validateParams(idParam), async (req, res) => {
  const academy = await Academy.findById(req.validatedParams.id);
  const checkout = academy?.onboarding;
  if (!checkout?.receipt?.path) throw notFound("RECEIPT_NOT_FOUND", "This application has no receipt.");
  if (req.query.reviewId !== checkout.reviewId) {
    throw conflict("REVIEW_CHANGED", "The receipt changed. Reload the application.");
  }
  const { url } = await req.app.locals.storage.signedUrl(checkout.receipt.bucket || BUCKETS.receipts, checkout.receipt.path, 120);
  res.set("Cache-Control", "no-store");
  res.json({ url, expiresIn: 120 });
});

router.post("/:id/decision", validateParams(idParam), validateBody(applicationDecisionSchema), async (req, res) => {
  const id = req.validatedParams.id;
  if (!(await Academy.exists({ _id: id }))) throw notFound("ACADEMY_NOT_FOUND", "That academy does not exist.");
  const result = await withAcademyWriteLock(id, async () => {
    const academy = await Academy.findById(id);
    const owner = await User.findOne({ _id: academy?.ownerId, academyId: id, role: "owner" }).select("status");
    if (!academy || !owner || owner.status === "disabled") {
      throw conflict("APPLICATION_INCOMPLETE", "The academy has no available owner account to review.");
    }
    if (academy.applicationStatus === "rejected") {
      throw conflict("APPLICATION_ALREADY_REVIEWED", "This application was rejected.");
    }

    const { decision, reason } = req.body;
    let changed = true;
    if (academy.onboarding) {
      ({ changed } = await reviewOnboarding(academy, req.body, req.user._id));
    } else {
      if (academy.applicationStatus !== "pending") {
        throw conflict("APPLICATION_ALREADY_REVIEWED", "A decision was already recorded for this application.");
      }
      const status = decision === "approved" ? "active" : "rejected";
      await User.updateOne({ _id: owner._id }, { $set: { status } });
      academy.applicationStatus = decision;
      academy.rejectionReason = decision === "rejected" ? reason : "";
      await academy.save();
    }
    if (changed) {
      const outcome = academy.applicationStatus === "pending" && academy.onboarding?.status === "needs_correction"
        ? "correction_requested" : decision;
      await audit(req, { action: `academy.application.${outcome}`, entityType: "Academy", entityId: academy._id, academyId: academy._id });
      if (academy.onboarding && (outcome === "approved" || (outcome === "correction_requested" && academy.onboarding.annualPrice > 0))) {
        await audit(req, {
          action: outcome === "approved" ? "subscription.activated" : "subscription.payment.correction_requested",
          entityType: "Academy", entityId: academy._id, academyId: academy._id,
        });
      }
    }
    return {
      id,
      applicationStatus: academy.applicationStatus,
      rejectionReason: academy.rejectionReason,
      ownerStatus: (await User.findById(academy.ownerId).select("status"))?.status || null,
      checkout: onboardingView(academy, { reviewer: true }),
    };
  });
  res.json(result);
});

export default router;
