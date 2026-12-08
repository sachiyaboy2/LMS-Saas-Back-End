import { Academy, Subscription, User } from "../models/index.js";
import { withCapacity, withStudentAccountLock } from "./planLimits.js";
import { academyBlockReason } from "./subscription.js";
import { badRequest, conflict, notReady } from "../utils/errors.js";

export function membershipFilter(accountId) {
  return {
    role: "student", academyId: { $ne: null }, deletionPending: { $ne: true },
    $or: [{ _id: accountId }, { studentAccountId: accountId }],
  };
}

export async function academyAcceptingStudents(slug) {
  const academy = await Academy.findOne({ slug });
  const subscription = academy && await Subscription.findOne({ academyId: academy._id });
  if (academyBlockReason(academy, subscription)) {
    throw badRequest("ACADEMY_UNAVAILABLE", "That academy is not accepting registrations.", {
      academySlug: "That academy is not accepting registrations.",
    });
  }
  return academy;
}

export async function createStudentMembership(academy, data, { account, passwordHash, activeMembershipId } = {}) {
  const alreadyJoined = () =>
    conflict("ACADEMY_ALREADY_JOINED", "You already have a membership in this academy.");

  const create = async () => {
    if (account && !(await User.exists({ _id: activeMembershipId, academyId: { $ne: null }, deletionPending: { $ne: true } }))) {
      throw conflict("MEMBERSHIP_CHANGED", "Your student membership changed. Sign in again.");
    }
    if (account && await User.exists({
      role: "student", academyId: academy._id, $or: membershipFilter(account._id).$or,
    })) {
      throw alreadyJoined();
    }

    try {
      return await User.create({
        name: data.name,
        email: account?.email || data.email,
        passwordHash,
        studentAccountId: account?._id || null,
        phone: data.phone,
        role: "student",
        academyId: academy._id,
        status: "active",
        studentProfile: {
          exam: data.exam,
          examYear: data.examYear,
          grade: data.grade,
          school: data.school,
          phone: data.phone,
          ageAtRegistration: data.ageAtRegistration,
          identityNumber: data.identityNumber || "",
          approvalStatus: "pending",
          allowedGrades: [],
          accessExpiresAt: null,
        },
      });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      if (account && error.keyPattern?.studentAccountId) throw alreadyJoined();
      if (account && error.keyPattern?.email) {
        throw notReady("MEMBERSHIPS_NOT_READY", "Joining another academy is temporarily unavailable. Contact platform support.");
      }
      throw conflict("EMAIL_ALREADY_EXISTS", "That email is already registered. Sign in to join another academy.", {
        email: "That email is already registered. Sign in to join another academy.",
      });
    }
  };
  return withCapacity(academy._id, "maxStudents", () =>
    account ? withStudentAccountLock(account._id, create) : create(),
  );
}
