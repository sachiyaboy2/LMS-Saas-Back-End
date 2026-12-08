import { Router } from "express";
import { z } from "zod";
import { Academy, Asset } from "../../models/index.js";
import { validateBody } from "../../middleware/validate.js";
import { academyPatchSchema } from "../../utils/schemas.js";
import { logoUpload, assertUpload, LOGO_RULES } from "../../middleware/upload.js";
import { requireAcademyOperational } from "../../middleware/auth.js";
import { renameAcademySlug } from "../../services/slug.js";
import { buildAssetPath, BUCKETS } from "../../services/storage.js";
import { resolveLogoUrl } from "../../services/branding.js";
import { audit } from "../../services/audit.js";
import { iso } from "../../utils/dates.js";
import { downloadLogo } from "../../services/remoteLogo.js";
import { academyMutation } from "../../services/planLimits.js";

const router = Router();

async function academyView(req, academy) {
  const storage = req.app.locals.storage;
  const config = req.app.locals.config;
  const logoUrl = await resolveLogoUrl(academy, storage);

  return {
    id: String(academy._id),
    name: academy.name,
    slug: academy.slug,
    applicationStatus: academy.applicationStatus,
    rejectionReason: academy.rejectionReason || "",
    suspended: Boolean(academy.suspended),
    subjects: academy.subjects || [],
    teacherDisplayName: academy.branding?.teacherDisplayName || "",
    tagline: academy.branding?.tagline || "",
    description: academy.branding?.description || "",
    primaryColor: academy.branding?.primaryColor || "#6D4AFF",
    contactEmail: academy.branding?.contactEmail || "",
    contactPhone: academy.branding?.contactPhone || "",
    bankInstructions: academy.branding?.bankInstructions || "",
    logoUrl,
    publicUrl: `${config.appPublicUrl}/a/${academy.slug}`,
    registrationUrl: `${config.appPublicUrl}/a/${academy.slug}/register`,
    createdAt: iso(academy.createdAt),
    updatedAt: iso(academy.updatedAt),
  };
}

/** GET /api/teacher/academy - readable even when the subscription has lapsed. */
router.get("/", async (req, res, next) => {
  try {
    const academy = await Academy.findOne({
      _id: req.user.academyId,
      ownerId: req.user._id,
    });
    if (!academy) {
      return res.status(404).json({
        error: { code: "ACADEMY_NOT_FOUND", message: "That academy does not exist." },
      });
    }
    res.json(await academyView(req, academy));
  } catch (error) {
    next(error);
  }
});

/** PATCH /api/teacher/academy - branding and slug. Ids and ownership never change. */
router.patch("/", requireAcademyOperational, validateBody(academyPatchSchema), async (req, res, next) => {
  try {
    let academy = await Academy.findOne({ _id: req.user.academyId, ownerId: req.user._id });
    if (!academy) {
      return res.status(404).json({
        error: { code: "ACADEMY_NOT_FOUND", message: "That academy does not exist." },
      });
    }

    const { slug, name, ...branding } = req.body;
    const beforeSlug = academy.slug;

    if (name !== undefined) academy.name = name;
    for (const [key, value] of Object.entries(branding)) {
      if (value !== undefined) academy.branding[key] = value;
    }
    await academy.save();

    if (slug && slug !== beforeSlug) {
      academy = await renameAcademySlug(academy, slug);
      await audit(req, {
        action: "academy.slug.changed",
        entityType: "Academy",
        entityId: academy._id,
        meta: { from: beforeSlug, to: academy.slug },
      });
    }

    await audit(req, {
      action: "academy.branding.updated",
      entityType: "Academy",
      entityId: academy._id,
      meta: { fields: Object.keys(req.body) },
    });

    res.json(await academyView(req, academy));
  } catch (error) {
    next(error);
  }
});

/** POST /api/teacher/academy/logo - PNG/JPEG/WebP, max 2MB. */
const saveLogo = academyMutation(async (req, res, next) => {
  try {
    const academy = await Academy.findOne({ _id: req.user.academyId, ownerId: req.user._id });
    if (!academy) {
      return res.status(404).json({
        error: { code: "ACADEMY_NOT_FOUND", message: "That academy does not exist." },
      });
    }

    const storage = req.app.locals.storage;
    const detected = assertUpload(req.file, LOGO_RULES);
    const objectPath = buildAssetPath("logo", academy._id, detected.ext);

    await storage.upload(BUCKETS.branding, objectPath, req.file.buffer, detected.mime);

    let asset;
    try {
      asset = await Asset.create({
      academyId: academy._id,
      ownerId: req.user._id,
      bucket: BUCKETS.branding,
      path: objectPath,
      originalName: req.file.originalname || `logo.${detected.ext}`,
      mime: detected.mime,
      size: req.file.size,
      kind: "logo",
      });
      academy.branding.logoAssetId = asset._id;
      await academy.save();
    } catch (error) {
      const current = await Academy.findById(academy._id).select("branding.logoAssetId").catch(() => undefined);
      if (current !== undefined && !current?.branding?.logoAssetId?.equals(asset?._id)) {
        await storage.remove(BUCKETS.branding, objectPath).then(() => asset?.deleteOne()).catch(() => {});
      }
      throw error;
    }

    await audit(req, {
      action: "academy.logo.updated",
      entityType: "Academy",
      entityId: academy._id,
      meta: {},
    });

    res.json(await academyView(req, academy));
  } catch (error) {
    next(error);
  }
});

router.post("/logo", requireAcademyOperational, logoUpload, saveLogo);
router.post("/logo/import", requireAcademyOperational,
  validateBody(z.object({ url: z.string().trim().max(2048) })),
  async (req, res, next) => {
    req.file = await downloadLogo(req.body.url);
    next();
  }, saveLogo,
);

export default router;
