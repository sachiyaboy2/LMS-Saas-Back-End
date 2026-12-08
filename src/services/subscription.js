import { Academy, Subscription } from "../models/index.js";
import { isFuture } from "../utils/dates.js";

/**
 * Subscription state for an academy.
 * `active` requires a subscription document whose expiry is still in the future.
 */
export async function getSubscription(academyId) {
  if (!academyId) return null;
  return Subscription.findOne({ academyId });
}

export function subscriptionIsActive(subscription, now = new Date()) {
  return Boolean(subscription && isFuture(subscription.expiresAt, now));
}

export function subscriptionView(subscription) {
  if (!subscription) {
    return { status: "inactive", expiresAt: null, planName: null };
  }
  return {
    status: subscriptionIsActive(subscription) ? "active" : "expired",
    expiresAt: subscription.expiresAt ? subscription.expiresAt.toISOString() : null,
    planName: subscription.planName,
  };
}

/**
 * Full academy gate used by every scoped endpoint.
 * Returns a reason code, or null when the academy may operate.
 */
export function academyBlockReason(academy, subscription, now = new Date()) {
  if (!academy) return "NOT_FOUND";
  if (academy.applicationStatus !== "approved") return "ACADEMY_NOT_APPROVED";
  if (academy.suspended) return "ACADEMY_SUSPENDED";
  if (!subscriptionIsActive(subscription, now)) return "SUBSCRIPTION_EXPIRED";
  return null;
}

export async function loadAcademyContext(academyId) {
  const academy = await Academy.findById(academyId);
  const subscription = await getSubscription(academyId);
  return { academy, subscription };
}

export default {
  getSubscription,
  subscriptionIsActive,
  subscriptionView,
  academyBlockReason,
  loadAcademyContext,
};
