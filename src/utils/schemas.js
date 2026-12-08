import { z } from "zod";
import { objectIdPattern } from "./ids.js";
import { SLUG_PATTERN } from "../services/slug.js";

export const objectId = z.string().regex(objectIdPattern, "Invalid identifier.");
export const idParam = z.object({ id: objectId });
export const courseIdParam = z.object({ courseId: objectId });

const email = z
  .string()
  .trim()
  .min(3)
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email address.")
  .transform((value) => value.toLowerCase());

const password = z.string().min(8, "Use at least 8 characters.").max(200);

const phone = z.string().trim().min(7, "Enter a valid phone number.").max(25);

export const examSchema = z.enum(["AL", "OL"]);
export const gradeSchema = z.coerce.number().int().min(10).max(13);
export const termSchema = z.coerce.number().int().min(1).max(3);
export const categorySchema = z.enum(["theory", "revision", "paper", "practical"]);
export const coverToneSchema = z.string().trim().min(1).max(40);
export const onboardingPlanSchema = z.object({
  planId: objectId,
  annualPrice: z.number().finite().min(0),
  currency: z.string().trim().min(1).max(10),
});

/** Teacher registration. Role and status are never accepted from the client. */
export const registerTeacherSchema = z
  .object({
    name: z.string().trim().min(2).max(150),
    email,
    password,
    passwordConfirm: z.string(),
    phone,
    academyName: z.string().trim().min(2).max(150),
    slug: z.string().trim().toLowerCase().min(3).max(40),
    subjects: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
    description: z.string().trim().max(2000).optional(),
    plan: onboardingPlanSchema,
  })
  .superRefine((value, ctx) => {
    if (value.password !== value.passwordConfirm) {
      ctx.addIssue({
        code: "custom",
        path: ["passwordConfirm"],
        message: "Passwords do not match.",
      });
    }
    if (!SLUG_PATTERN.test(value.slug)) {
      ctx.addIssue({
        code: "custom",
        path: ["slug"],
        message: "Use lowercase letters, numbers and single hyphens.",
      });
    }
  });

/** Student registration. The exam year range comes from platform settings. */
export function registerStudentSchema({ min, max, joining = false }) {
  return z
    .object({
      name: z.string().trim().min(2).max(150),
      ...(joining ? {} : { email, password, passwordConfirm: z.string() }),
      phone,
      school: z.string().trim().min(1).max(200),
      exam: examSchema,
      examYear: z.coerce.number().int().min(min).max(max),
      grade: gradeSchema,
      ageAtRegistration: z.coerce.number().int().min(5).max(100),
      identityNumber: z.string().trim().max(40).optional(),
      academySlug: z.string().trim().toLowerCase().min(3).max(40),
    })
    .superRefine((value, ctx) => {
      if (value.password !== value.passwordConfirm) {
        ctx.addIssue({
          code: "custom",
          path: ["passwordConfirm"],
          message: "Passwords do not match.",
        });
      }
      if (value.exam === "AL") {
        if (!value.identityNumber) {
          ctx.addIssue({
            code: "custom",
            path: ["identityNumber"],
            message: "A/L students must provide an identity number.",
          });
        }
        if (![12, 13].includes(value.grade)) {
          ctx.addIssue({
            code: "custom",
            path: ["grade"],
            message: "A/L students must be in Grade 12 or 13.",
          });
        }
      }
      if (value.exam === "OL" && ![10, 11].includes(value.grade)) {
        ctx.addIssue({
          code: "custom",
          path: ["grade"],
          message: "O/L students must be in Grade 10 or 11.",
        });
      }
    });
}

export const academySlugSchema = z.string().trim().toLowerCase().min(3).max(40);
export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(200),
  academySlug: academySlugSchema.optional(),
});

/** Account settings. Never role, email, academyId or status. */
export const mePatchSchema = z.object({
  name: z.string().trim().min(2).max(150),
  phone: phone.optional(),
});

/** Change password: verify the current one, bump sessionVersion, keep this session. */
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: password,
});

export const studentProfilePatchSchema = z
  .object({
    phone: phone.optional(),
    school: z.string().trim().min(1).max(200).optional(),
    password: password.optional(),
    currentPassword: z.string().max(200).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.password && !value.currentPassword) {
      ctx.addIssue({
        code: "custom",
        path: ["currentPassword"],
        message: "Enter your current password to set a new one.",
      });
    }
  });

export const courseCreateSchema = z.object({
  title: z.string().trim().min(2).max(200),
  subject: z.string().trim().min(1).max(100),
  exam: examSchema,
  examYear: z.coerce.number().int().min(2000).max(2100),
  description: z.string().trim().max(5000).default(""),
  fee: z.coerce.number().min(0).default(0),
  coverTone: coverToneSchema.default("violet"),
  status: z.enum(["draft"]).default("draft"),
});

export const coursePatchSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  subject: z.string().trim().min(1).max(100).optional(),
  exam: examSchema.optional(),
  examYear: z.coerce.number().int().min(2000).max(2100).optional(),
  description: z.string().trim().max(5000).optional(),
  fee: z.coerce.number().min(0).optional(),
  coverTone: coverToneSchema.optional(),
  status: z.enum(["draft", "published", "archived"]).optional(),
});

export const classCreateSchema = z.object({
  name: z.string().trim().min(1).max(150),
  description: z.string().trim().max(2000).optional(),
  scheduleText: z.string().trim().max(300).default(""),
  timezone: z.string().trim().max(60).default("Asia/Colombo"),
  status: z.enum(["active"]).default("active"),
});

export const classPatchSchema = z.object({
  name: z.string().trim().min(1).max(150).optional(),
  description: z.string().trim().max(2000).optional(),
  scheduleText: z.string().trim().max(300).optional(),
  timezone: z.string().trim().max(60).optional(),
  status: z.enum(["active", "archived"]).optional(),
});

export const videoInputSchema = z.object({
  id: objectId.optional(),
  title: z.string().trim().min(1).max(200),
  type: z.enum(["youtube", "zoom"]),
  url: z.string().trim().min(1).max(2000),
  description: z.string().trim().max(2000).optional(),
  liveAt: z.string().datetime().nullable().optional(),
  sortOrder: z.coerce.number().int().min(0).optional(),
});

export const videosPutSchema = z.object({
  videos: z.array(videoInputSchema).max(100, "A lesson can hold at most 100 videos."),
});

export const lessonCreateSchema = z.object({
  topic: z.string().trim().max(100).default(""),
  sharedExamYears: z.array(z.coerce.number().int().min(2000).max(2100)).max(30).transform((years) => [...new Set(years)]).optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).default(""),
  grade: gradeSchema,
  term: termSchema,
  category: categorySchema,
  classId: objectId.nullable().optional(),
  sortOrder: z.coerce.number().int().min(0).optional(),
  status: z.enum(["draft"]).default("draft"),
  publishAt: z.string().datetime().nullable().optional(),
  videos: z.array(videoInputSchema).max(100).optional(),
});

export const lessonPatchSchema = z.object({
  topic: z.string().trim().max(100).optional(),
  sharedExamYears: z.array(z.coerce.number().int().min(2000).max(2100)).max(30).transform((years) => [...new Set(years)]).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(5000).optional(),
  grade: gradeSchema.optional(),
  term: termSchema.optional(),
  category: categorySchema.optional(),
  classId: objectId.nullable().optional(),
  sortOrder: z.coerce.number().int().min(0).optional(),
  status: z.enum(["draft", "published"]).optional(),
  publishAt: z.string().datetime().nullable().optional(),
});

export const lessonReorderSchema = z.object({
  courseId: objectId,
  ids: z.array(objectId).min(1).max(500),
});

export const studentApprovalSchema = z
  .object({
    status: z.enum(["approved", "rejected"]),
    reason: z.string().trim().max(1000).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.status === "rejected" && !value.reason) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "A rejection reason is required." });
    }
  });

export const studentAcademicsSchema = z
  .object({
    exam: examSchema.optional(),
    examYear: z.coerce.number().int().min(2000).max(2100).optional(),
    grade: gradeSchema.optional(),
    allowedGrades: z.array(gradeSchema).max(4).optional(),
    accessExpiresAt: z.string().datetime().nullable().optional(),
  })
  .superRefine((value, ctx) => {
    const exam = value.exam;
    const grade = value.grade;
    if (exam === "AL" && grade !== undefined && ![12, 13].includes(grade)) {
      ctx.addIssue({ code: "custom", path: ["grade"], message: "A/L requires Grade 12 or 13." });
    }
    if (exam === "OL" && grade !== undefined && ![10, 11].includes(grade)) {
      ctx.addIssue({ code: "custom", path: ["grade"], message: "O/L requires Grade 10 or 11." });
    }
  });

export const enrollmentCreateSchema = z.object({ courseId: objectId });

export const enrollmentApproveSchema = z.object({
  note: z.string().trim().max(1000).optional(),
  paymentId: objectId.optional(),
});

export const enrollmentRejectSchema = z.object({
  reason: z.string().trim().min(1, "A rejection reason is required.").max(1000),
});

export const paymentReviewSchema = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    reason: z.string().trim().max(1000).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.decision === "rejected" && !value.reason) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "A rejection reason is required." });
    }
  });

export const assistantCreateSchema = z.object({
  name: z.string().trim().min(2).max(150),
  email,
  password,
});

export const assistantPatchSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  email: email.optional(),
  status: z.enum(["active", "disabled"]).optional(),
});
export const assistantPasswordSchema = z.object({ password });

export const academyPatchSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  teacherDisplayName: z.string().trim().max(150).optional(),
  tagline: z.string().trim().max(300).optional(),
  description: z.string().trim().max(5000).optional(),
  primaryColor: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour like #6D4AFF.")
    .optional(),
  contactEmail: z.string().trim().max(254).optional(),
  contactPhone: z.string().trim().max(25).optional(),
  bankInstructions: z.string().trim().max(3000).optional(),
  slug: z.string().trim().toLowerCase().min(3).max(40).optional(),
});

export const subscriptionRenewSchema = z.object({
  planId: objectId.optional(),
  reference: z.string().trim().min(1, "A payment reference is required.").max(200),
  planName: z.string().trim().max(120).optional(),
  annualPrice: z.coerce.number().min(0).optional(),
});

export const suspensionPatchSchema = z
  .object({
    suspended: z.boolean(),
    reason: z.string().trim().max(1000).optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.reason) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "A reason is required." });
    }
  });

export const applicationDecisionSchema = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    reason: z.string().trim().max(1000).optional(),
    reviewId: z.uuid().optional(),
    paymentVerified: z.boolean().optional(),
    final: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.decision === "rejected" && !value.reason) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "A rejection reason is required." });
    }
  });

const planLimit = z.number().int().min(0).max(1000000).nullable().optional();
export const planCreateSchema = z.object({
  maxStudents: planLimit,
  maxCourses: planLimit,
  maxAssistants: planLimit,
  name: z.string().trim().min(1).max(120),
  annualPrice: z.coerce.number().min(0),
  currency: z.string().trim().max(10).default("LKR"),
  features: z.array(z.string().trim().max(200)).max(50).default([]),
  active: z.boolean().default(true),
});

export const planPatchSchema = planCreateSchema.partial();

export const settingsPatchSchema = z.object({
  platformName: z.string().trim().min(1).max(120).optional(),
  supportEmail: z.union([z.literal(""), z.email().max(254)]).optional(),
  supportWhatsApp: z.string().trim().regex(/^(?:|\+[1-9]\d{7,14})$/, "Enter an international number such as +94771234567.").optional(),
  defaultCurrency: z.string().trim().max(10).optional(),
  examYearMin: z.coerce.number().int().min(2000).max(2100).optional(),
  examYearMax: z.coerce.number().int().min(2000).max(2100).optional(),
  retentionNote: z.string().trim().max(2000).optional(),
  subscriptionPaymentInstructions: z.string().trim().max(2000).optional(),
});

export const listQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.string().trim().max(40).optional(),
  subject: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const paymentUploadSchema = z.object({
  amount: z.coerce.number().min(0),
  reference: z.string().trim().max(200).optional(),
});

export default {
  objectId,
  idParam,
  registerTeacherSchema,
  registerStudentSchema,
  loginSchema,
};
