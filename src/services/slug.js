import { Academy } from "../models/index.js";
import { conflict, badRequest } from "../utils/errors.js";

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Names the platform keeps for itself. Never assignable to an academy. */
export const RESERVED_SLUGS = new Set([
  "admin",
  "api",
  "app",
  "assets",
  "auth",
  "login",
  "logout",
  "register",
  "signup",
  "signin",
  "superadmin",
  "platform",
  "public",
  "static",
  "www",
  "zavlea",
  "help",
  "support",
  "pricing",
  "plans",
  "about",
  "contact",
  "terms",
  "privacy",
  "dashboard",
  "teacher",
  "student",
  "assistant",
  "owner",
  "settings",
  "billing",
  "subscription",
  "a",
]);

export function normalizeSlug(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

export function validateSlugShape(slug) {
  if (slug.length < 3 || slug.length > 40) {
    throw badRequest("SLUG_INVALID", "Slug must be 3 to 40 characters.", {
      slug: "Slug must be 3 to 40 characters.",
    });
  }
  if (!SLUG_PATTERN.test(slug)) {
    throw badRequest("SLUG_INVALID", "Slug may only use lowercase letters, numbers and single hyphens.", {
      slug: "Use lowercase letters, numbers and single hyphens.",
    });
  }
  if (RESERVED_SLUGS.has(slug)) {
    throw conflict("SLUG_RESERVED", "That address is reserved.", {
      slug: "That address is reserved.",
    });
  }
}

/** Throws SLUG_ALREADY_EXISTS when another academy owns it. */
export async function assertSlugAvailable(slug, exceptAcademyId = null) {
  const query = { slug };
  if (exceptAcademyId) query._id = { $ne: exceptAcademyId };

  const existing = await Academy.findOne(query).select("_id");
  if (existing) {
    throw conflict("SLUG_ALREADY_EXISTS", "That academy address is already taken.", {
      slug: "That academy address is already taken.",
    });
  }
}

/**
 * Atomic rename. The conditional update on the old slug means two concurrent
 * renames can never both succeed, and ids/ownership are never touched.
 */
export async function renameAcademySlug(academy, nextSlug) {
  const slug = normalizeSlug(nextSlug);
  validateSlugShape(slug);

  if (academy.slug === slug) return academy;

  await assertSlugAvailable(slug, academy._id);

  try {
    const updated = await Academy.findOneAndUpdate(
      { _id: academy._id, slug: academy.slug },
      { $set: { slug } },
      { new: true }
    );

    if (!updated) {
      throw conflict("SLUG_ALREADY_EXISTS", "That academy address is already taken.", {
        slug: "That academy address is already taken.",
      });
    }

    return updated;
  } catch (error) {
    if (error?.code === 11000) {
      throw conflict("SLUG_ALREADY_EXISTS", "That academy address is already taken.", {
        slug: "That academy address is already taken.",
      });
    }
    throw error;
  }
}

export default {
  SLUG_PATTERN,
  RESERVED_SLUGS,
  normalizeSlug,
  validateSlugShape,
  assertSlugAvailable,
  renameAcademySlug,
};
