import { limitsFor } from "./planLimits.js";
import { maskIdentity } from "../utils/mask.js";
import { iso } from "../utils/dates.js";
import { allowedGradesFor } from "./access.js";
import { subscriptionIsActive, subscriptionView } from "./subscription.js";

const id = (value) => (value ? String(value._id || value) : null);

/** GET /api/me and POST /api/auth/login share this exact shape. */
export function sessionPayload(
  user,
  academy,
  subscription,
  { logoUrl = null } = {},
) {
  const payload = {
    user: {
      id: id(user),
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      phone: user.phone || "",
      academyId: id(user.academyId),
    },
    academy: null,
    subscription: null,
  };

  if (user.role === "student" && user.studentProfile) {
    const p = user.studentProfile;
    payload.user.student = {
      exam: p.exam,
      examYear: p.examYear,
      grade: p.grade,
      school: p.school || "",
      phone: p.phone || "",
      ageAtRegistration: p.ageAtRegistration,
      identityMasked: maskIdentity(p.identityNumber),
      approvalStatus: p.approvalStatus,
      rejectionReason: p.rejectionReason || "",
      allowedGrades: p.allowedGrades || [],
      accessExpiresAt: iso(p.accessExpiresAt),
    };
  }

  if (academy) {
    payload.academy = {
      id: id(academy),
      name: academy.name,
      slug: academy.slug,
      primaryColor: academy.branding?.primaryColor || "#6D4AFF",
      logoUrl,
      tagline: academy.branding?.tagline || "",
      contactEmail: academy.branding?.contactEmail || "",
      contactPhone: academy.branding?.contactPhone || "",
      ...(user.role === "student"
        ? { bankInstructions: academy.branding?.bankInstructions || "" }
        : {}),
      applicationStatus: academy.applicationStatus,
      suspended: Boolean(academy.suspended),
      subscriptionActive: subscriptionIsActive(subscription),
    };
    payload.subscription = subscriptionView(subscription);
  }

  return payload;
}

/** Student list item. NEVER contains identityNumber. */
export function studentListItem(user) {
  const p = user.studentProfile || {};
  return {
    id: id(user),
    name: user.name,
    email: user.email,
    phone: p.phone || "",
    school: p.school || "",
    exam: p.exam,
    examYear: p.examYear,
    grade: p.grade,
    ageAtRegistration: p.ageAtRegistration,
    identityMasked: maskIdentity(p.identityNumber),
    approvalStatus: p.approvalStatus,
    accessExpiresAt: iso(p.accessExpiresAt),
    allowedGrades: p.allowedGrades || [],
    createdAt: iso(user.createdAt),
  };
}

/** Owner-only single student. The only place identityNumber may appear. */
export function studentDetail(user) {
  const p = user.studentProfile || {};
  return {
    ...studentListItem(user),
    identityNumber: p.identityNumber || "",
    rejectionReason: p.rejectionReason || "",
    status: user.status,
    effectiveGrades: allowedGradesFor(p),
    lastLoginAt: iso(user.lastLoginAt),
  };
}

export function courseListItem(course, extra = {}) {
  return {
    id: id(course),
    title: course.title,
    subject: course.subject,
    exam: course.exam,
    examYear: course.examYear,
    description: course.description || "",
    fee: course.fee,
    currency: course.currency,
    coverTone: course.coverTone,
    status: course.status,
    createdAt: iso(course.createdAt),
    updatedAt: iso(course.updatedAt),
    ...extra,
  };
}

export function classView(batch) {
  return {
    id: id(batch),
    courseId: id(batch.courseId),
    name: batch.name,
    description: batch.description || "",
    scheduleText: batch.scheduleText || "",
    schedule: batch.scheduleText || "",
    timezone: batch.timezone,
    status: batch.status,
    createdAt: iso(batch.createdAt),
  };
}

/** Teacher view of a lesson: full detail including video URLs. */
export function lessonTeacherView(lesson) {
  return {
    id: id(lesson),
    courseId: id(lesson.courseId),
    classId: id(lesson.classId),
    sharedExamYears: lesson.sharedExamYears || [],
    title: lesson.title,
    topic: lesson.topic || "",
    description: lesson.description || "",
    grade: lesson.grade,
    term: lesson.term,
    category: lesson.category,
    sortOrder: lesson.sortOrder,
    status: lesson.status,
    publishAt: iso(lesson.publishAt),
    videoCount: (lesson.videos || []).length,
    videos: (lesson.videos || [])
      .slice()
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
      .map((video) => ({
        id: String(video._id),
        title: video.title,
        type: video.type,
        url: video.url,
        description: video.description || "",
        liveAt: iso(video.liveAt),
        sortOrder: video.sortOrder || 0,
      })),
    createdAt: iso(lesson.createdAt),
    updatedAt: iso(lesson.updatedAt),
  };
}

/** Learning list: metadata only, never URLs. */
export function lessonLearningView(lesson, { locked, lockReason }) {
  return {
    id: id(lesson),
    title: lesson.title,
    topic: lesson.topic || "",
    grade: lesson.grade,
    term: lesson.term,
    category: lesson.category,
    videoCount: (lesson.videos || []).length,
    publishedAt: iso(lesson.publishAt || lesson.createdAt),
    locked: Boolean(locked),
    lockReason: lockReason || null,
  };
}

export function paymentView(payment, extra = {}) {
  return {
    id: id(payment),
    amount: payment.amount,
    currency: payment.currency,
    reference: payment.reference || "",
    status: payment.status,
    submittedAt: iso(payment.createdAt),
    reviewedAt: iso(payment.reviewedAt),
    reviewReason: payment.reviewReason || "",
    ...extra,
  };
}

export function academyPublicCard(academy, { logoUrl = null } = {}) {
  return {
    id: id(academy),
    name: academy.name,
    slug: academy.slug,
    tagline: academy.branding?.tagline || "",
    logoUrl,
    primaryColor: academy.branding?.primaryColor || "#6D4AFF",
    subjects: academy.subjects || [],
  };
}

export function academyPublicPage(academy, { logoUrl = null } = {}) {
  return {
    ...academyPublicCard(academy, { logoUrl }),
    description: academy.branding?.description || "",
    contactEmail: academy.branding?.contactEmail || "",
    contactPhone: academy.branding?.contactPhone || "",
    bankInstructions: academy.branding?.bankInstructions || "",
  };
}

export function planView(plan) {
  return {
    id: id(plan),
    name: plan.name,
    annualPrice: plan.annualPrice,
    currency: plan.currency,
    features: plan.features || [],
    ...limitsFor(plan),
    active: Boolean(plan.active),
  };
}

export default {
  sessionPayload,
  studentListItem,
  studentDetail,
  courseListItem,
  classView,
  lessonTeacherView,
  lessonLearningView,
  paymentView,
  academyPublicCard,
  academyPublicPage,
  planView,
};
