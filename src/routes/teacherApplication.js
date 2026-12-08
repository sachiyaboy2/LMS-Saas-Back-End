import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireOwner } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { receiptUpload, assertUpload, RECEIPT_RULES } from "../middleware/upload.js";
import { Academy, Subscription } from "../models/index.js";
import { BUCKETS } from "../services/storage.js";
import { onboardingQuote, onboardingView } from "../services/academyOnboarding.js";
import { withAcademyWriteLock } from "../services/planLimits.js";
import { audit } from "../services/audit.js";
import { onboardingPlanSchema } from "../utils/schemas.js";
import { badRequest, conflict, notFound } from "../utils/errors.js";

const router = Router();
router.use(requireAuth, requireOwner);

const ownerScope = (req) => ({ _id: req.user.academyId, ownerId: req.user._id });
async function ownerAcademy(req) {
  const academy = await Academy.findOne(ownerScope(req));
  if (!academy) throw notFound("ACADEMY_NOT_FOUND", "Your academy could not be found.");
  return academy;
}
const response = (academy) => ({
  academyName: academy.name,
  applicationStatus: academy.applicationStatus,
  rejectionReason: academy.rejectionReason || "",
  checkout: onboardingView(academy),
});

router.get("/", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(response(await ownerAcademy(req)));
});

// Resume an application submitted before plan selection was introduced.
router.post("/plan", validateBody(onboardingPlanSchema), async (req, res) => {
  const academy = await ownerAcademy(req);
  const quote = await onboardingQuote(req.body);
  const updated = await withAcademyWriteLock(academy._id, async () => {
    if (await Subscription.exists({ academyId: academy._id })) {
      throw conflict("APPLICATION_HAS_SUBSCRIPTION", "A subscription has already been recorded. Contact platform support.");
    }
    return Academy.findOneAndUpdate({
      ...ownerScope(req), applicationStatus: "pending", onboarding: { $exists: false },
    }, { $set: { onboarding: quote } }, { new: true, runValidators: true });
  });
  if (!updated) throw conflict("PLAN_ALREADY_SELECTED", "This academy already has a plan or review decision. Refresh the page.");
  res.json(response(updated));
});

const referenceSchema = z.string().trim().min(2).max(120);
const uploadAllowed = ["awaiting_payment", "needs_correction"];

router.post("/submit", receiptUpload, async (req, res) => {
  const academy = await ownerAcademy(req);
  const checkout = academy.onboarding;
  if (academy.applicationStatus !== "pending" || !uploadAllowed.includes(checkout?.status)) {
    throw conflict("APPLICATION_NOT_OPEN", "This application cannot accept a submission now. Refresh to see its current status.");
  }

  const storage = req.app.locals.storage;
  const reviewId = randomUUID();
  let receipt;
  if (checkout.annualPrice > 0) {
    const reference = referenceSchema.safeParse(req.body?.reference);
    if (!reference.success) {
      throw badRequest("VALIDATION_ERROR", "Enter the transfer reference shown on your receipt.", {
        reference: "Enter a reference between 2 and 120 characters.",
      });
    }
    const { ext, mime } = assertUpload(req.file, RECEIPT_RULES);
    const path = `academy-onboarding/${academy.id}/${reviewId}.${ext}`;
    const sha256 = createHash("sha256").update(req.file.buffer).digest("hex");
    const duplicate = await Academy.exists({ _id: { $ne: academy._id }, "onboarding.receipt.sha256": sha256 });
    if (duplicate) throw conflict("RECEIPT_ALREADY_USED", "This receipt was already submitted for an application. Use the receipt for this academy.");
    try {
      await storage.upload(BUCKETS.subscriptions, path, req.file.buffer, mime);
    } catch (error) {
      await storage.remove(BUCKETS.subscriptions, path).catch(() => {});
      throw error;
    }
    receipt = { bucket: BUCKETS.subscriptions, path, mime, sha256, reference: reference.data };
  }

  const set = {
    "onboarding.status": "pending_review",
    "onboarding.submittedAt": new Date(),
    "onboarding.reviewId": reviewId,
    "onboarding.reviewNote": "",
    ...(receipt ? { "onboarding.receipt": receipt } : {}),
  };
  let saved;
  try {
    saved = await Academy.findOneAndUpdate({
      ...ownerScope(req), applicationStatus: "pending",
      "onboarding.status": checkout.status, "onboarding.reviewId": checkout.reviewId,
    }, { $set: set }, { new: true, runValidators: true });
    if (!saved) throw conflict("APPLICATION_CHANGED", "The application changed during upload. Refresh to check its status.");
  } catch (error) {
    // A lost DB acknowledgement can still mean the receipt was saved.
    if (receipt) {
      const current = await Academy.findById(academy._id).select("onboarding.reviewId").catch(() => undefined);
      if (current?.onboarding?.reviewId === reviewId) saved = await ownerAcademy(req);
      else if (current !== undefined) await storage.remove(receipt.bucket, receipt.path).catch(() => {});
    }
    if (!saved && error.code === 11000) {
      throw conflict("RECEIPT_ALREADY_USED", "This receipt was already submitted for an application. Use the receipt for this academy.");
    }
    if (!saved) throw error;
  }

  if (receipt && checkout.receipt?.path) {
    await storage.remove(checkout.receipt.bucket || BUCKETS.receipts, checkout.receipt.path).catch(() => {
      console.error("[onboarding] unable to remove superseded receipt", academy.id);
    });
  }
  await audit(req, { action: receipt ? "subscription.payment.submitted" : "academy.application.submitted", entityType: "Academy", entityId: academy._id });
  res.status(201).json(response(saved));
});

export default router;
