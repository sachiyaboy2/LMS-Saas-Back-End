import { randomUUID } from "node:crypto";
import { Plan, Subscription, User, getSettings } from "../models/index.js";
import { addOneYear, startOfTodayUtc } from "../utils/dates.js";
import { badRequest, conflict, notReady } from "../utils/errors.js";

export async function onboardingQuote({ planId, annualPrice, currency }) {
  const [plan, settings] = await Promise.all([
    Plan.findOne({ _id: planId, active: true }),
    getSettings(),
  ]);
  if (!plan || plan.annualPrice !== annualPrice || plan.currency !== currency) {
    throw conflict("PLAN_CHANGED", "This plan changed. Refresh the plans and select one again.");
  }
  const instructions = settings.subscriptionPaymentInstructions?.trim() || "";
  if (plan.annualPrice > 0 && !instructions) {
    throw notReady("PAYMENT_SETUP_REQUIRED", "Bank transfer instructions are not available yet. Contact ZAVLEA support.");
  }
  return {
    planId: plan._id,
    planName: plan.name,
    annualPrice: plan.annualPrice,
    currency: plan.currency,
    paymentInstructions: plan.annualPrice > 0 ? instructions : "",
    status: plan.annualPrice > 0 ? "awaiting_payment" : "pending_review",
    reviewId: randomUUID(),
    ...(plan.annualPrice === 0 ? { submittedAt: new Date() } : {}),
  };
}

export function onboardingView(academy, { reviewer = false } = {}) {
  const checkout = academy.onboarding;
  if (!checkout) return null;
  return {
    status: checkout.status,
    planName: checkout.planName,
    annualPrice: checkout.annualPrice,
    currency: checkout.currency,
    submittedAt: checkout.submittedAt || null,
    reviewNote: checkout.reviewNote || "",
    hasReceipt: Boolean(checkout.receipt?.path),
    reference: checkout.receipt?.reference || "",
    ...(reviewer
      ? { reviewId: checkout.reviewId }
      : { paymentInstructions: checkout.paymentInstructions || "" }),
  };
}

/** Called under the academy write lock. The saved activation stage lets a
 * retry finish a partial database write without charging for a second year. */
export async function reviewOnboarding(academy, { decision, reason, reviewId, paymentVerified, final }, reviewer) {
  const checkout = academy.onboarding;
  if (reviewId !== checkout.reviewId) {
    throw conflict("REVIEW_CHANGED", "The application has changed. Reload and review the latest submission.");
  }
  if (checkout.status === "approved" && decision === "approved") return { changed: false };
  if (decision === "rejected" && final && ["awaiting_payment", "pending_review", "needs_correction"].includes(checkout.status)) {
    academy.applicationStatus = "rejected";
    academy.rejectionReason = reason;
    await User.updateOne({ _id: academy.ownerId, role: "owner" }, { $set: { status: "rejected" } });
    await academy.save();
    return { changed: true };
  }
  if (checkout.status !== "pending_review" && !(checkout.status === "activating" && decision === "approved")) {
    throw conflict("APPLICATION_NOT_READY", "This application is waiting for an updated submission.");
  }
  if (decision === "rejected") {
    checkout.status = "needs_correction";
    checkout.reviewNote = reason;
    checkout.reviewedAt = new Date();
    checkout.reviewedBy = reviewer;
    await academy.save();
    return { changed: true };
  }
  if (checkout.status === "pending_review") {
    if (checkout.annualPrice > 0 && (!checkout.receipt?.path || !paymentVerified)) {
      throw badRequest("PAYMENT_NOT_VERIFIED", "Check the receipt against the bank transaction before approving.", {
        paymentVerified: "Confirm that you verified the transfer.",
      });
    }
    checkout.status = "activating";
    checkout.reviewedAt = new Date();
    checkout.reviewedBy = reviewer;
    checkout.reviewNote = "";
    await academy.save();
  }

  const startsAt = startOfTodayUtc(checkout.reviewedAt);
  const expiresAt = addOneYear(startsAt);
  const initialPayment = {
    startsAt,
    expiresAt,
    reference: checkout.receipt?.reference || "",
    amount: checkout.annualPrice,
    recordedBy: checkout.reviewedBy,
    recordedAt: checkout.reviewedAt,
    idempotencyKey: checkout.reviewId,
  };
  await Subscription.updateOne(
    { academyId: academy._id },
    { $setOnInsert: {
      academyId: academy._id, startsAt, expiresAt,
      planId: checkout.planId, planName: checkout.planName,
      annualPrice: checkout.annualPrice, currency: checkout.currency, renewals: [initialPayment],
    } },
    { upsert: true },
  );
  await User.updateOne({ _id: academy.ownerId, role: "owner" }, { $set: { status: "active" } });
  academy.applicationStatus = "approved";
  academy.rejectionReason = "";
  checkout.status = "approved";
  await academy.save();
  return { changed: true };
}
