import { User } from "../models/index.js";
import { unauthorized, forbidden } from "../utils/errors.js";
import { loadAcademyContext, academyBlockReason } from "../services/subscription.js";
import { destroySession } from "../services/session.js";

/**
 * Resolve the session user. Disabled accounts and a sessionVersion mismatch
 * invalidate the session immediately, so disabling an assistant or resetting
 * their password kicks every existing session.
 *
 * Pending / rejected / suspended users keep their session on purpose: they may
 * sign in to see their status. Data endpoints still refuse them with 403.
 */
export async function loadSession(req, _res, next) {
  try {
    const userId = req.session?.userId;
    if (!userId) return next();

    const user = await User.findById(userId);
    if (!user || user.deletionPending || (user.role === "student" && !user.academyId) ||
        user.status === "disabled" || user.sessionVersion !== req.session.sessionVersion) {
      await destroySession(req);
      return next();
    }

    if (user.studentAccountId) {
      const account = await User.findById(user.studentAccountId).select("sessionVersion status role email");
      if (account?.role !== "student" || account.status === "disabled" ||
          account.sessionVersion !== req.session.accountVersion) {
        await destroySession(req);
        return next();
      }
      req.studentAccount = account;
    }

    req.user = user;
    req.academyId = user.academyId || null;
    return next();
  } catch (error) {
    return next(error);
  }
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(unauthorized("UNAUTHENTICATED", "Please sign in."));
  return next();
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) {
      return next(forbidden("FORBIDDEN", "You do not have permission to do this."));
    }
    return next();
  };
}

/** Owner-only teacher endpoints. Assistants get the contract's specific code. */
export function requireOwner(req, _res, next) {
  if (!req.user) return next(unauthorized());
  if (req.user.role === "assistant") {
    return next(forbidden("ASSISTANT_FORBIDDEN", "Assistants cannot use this area."));
  }
  if (req.user.role !== "owner") {
    return next(forbidden("FORBIDDEN", "You do not have permission to do this."));
  }
  return next();
}

export function requireStudent(req, _res, next) {
  if (!req.user) return next(unauthorized());
  if (req.user.role !== "student") {
    return next(forbidden("FORBIDDEN", "This area is for students."));
  }
  return next();
}

/** Approved students only. Pending students get a stable, specific code. */
export function requireStudentApproved(req, _res, next) {
  if (!req.user) return next(unauthorized());
  if (req.user.role !== "student") return next(forbidden("FORBIDDEN", "This area is for students."));
  if (req.user.studentProfile?.approvalStatus !== "approved") {
    return next(
      forbidden("STUDENT_NOT_APPROVED", "Your account is waiting for teacher approval.")
    );
  }
  return next();
}

/**
 * Academy must be approved, not suspended and on a live subscription before
 * the academy may operate. Subscription expiry blocks academy operations.
 */
export async function requireAcademyOperational(req, _res, next) {
  try {
    if (!req.user?.academyId) return next(forbidden("NO_ACADEMY", "No academy is linked to this account."));

    const { academy, subscription } = await loadAcademyContext(req.user.academyId);
    const reason = academyBlockReason(academy, subscription);

    if (reason === "NOT_FOUND") return next(forbidden("NO_ACADEMY", "No academy is linked to this account."));
    if (reason) {
      const messages = {
        ACADEMY_NOT_APPROVED: "This academy has not been approved yet.",
        ACADEMY_SUSPENDED: "This academy is suspended. Contact support.",
        SUBSCRIPTION_EXPIRED: "This academy's subscription has expired. Renew to continue.",
      };
      return next(forbidden(reason, messages[reason] || "This academy cannot operate right now."));
    }

    req.academy = academy;
    req.subscription = subscription;
    return next();
  } catch (error) {
    return next(error);
  }
}

export default {
  loadSession,
  requireAuth,
  requireRole,
  requireOwner,
  requireStudent,
  requireStudentApproved,
  requireAcademyOperational,
};
