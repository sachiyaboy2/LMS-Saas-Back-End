import { Router } from "express";
import { Asset, PaymentSubmission, Enrollment } from "../models/index.js";
import { requireAuth } from "../middleware/auth.js";
import { validateParams } from "../middleware/validate.js";
import { idParam } from "../utils/schemas.js";
import { forbidden, notFound } from "../utils/errors.js";
import { sameAcademy } from "../utils/ids.js";

const router = Router();

/**
 * GET /api/assets/:id/url
 * Short-lived signed URL. Only the owner, or the owner-teacher of the academy
 * that owns the receipt. Cross-tenant requests are a 404, never another
 * academy's file.
 */
router.get("/:id/url", requireAuth, validateParams(idParam), async (req, res, next) => {
  try {
    const storage = req.app.locals.storage;
    const asset = await Asset.findById(req.validatedParams.id);
    if (!asset) throw notFound("ASSET_NOT_FOUND", "That file does not exist.");

    const user = req.user;
    const isOwner = String(asset.ownerId) === String(user._id);

    // A superadmin has no academy and never gets student private records.
    let allowed = isOwner && sameAcademy(asset.academyId, user.academyId);

    if (!allowed && user.role === "owner" && asset.kind === "receipt") {
      if (!sameAcademy(asset.academyId, user.academyId)) {
        throw notFound("ASSET_NOT_FOUND", "That file does not exist.");
      }
      const payment = await PaymentSubmission.findOne({ assetId: asset._id });
      if (payment) {
        const enrollment = await Enrollment.findById(payment.enrollmentId).populate(
          "courseId",
          "createdBy"
        );
        allowed = Boolean(enrollment && sameAcademy(enrollment.academyId, user.academyId));
      }
    }

    if (!allowed) {
      // Never reveal that another academy's file exists.
      if (!sameAcademy(asset.academyId, user.academyId) && user.role !== "superadmin") {
        throw notFound("ASSET_NOT_FOUND", "That file does not exist.");
      }
      throw forbidden("ASSET_FORBIDDEN", "You do not have access to that file.");
    }

    const signed = await storage.signedUrl(asset.bucket, asset.path, req.app.locals.config.signedUrlTtl);
    res.json({ url: signed.url, expiresIn: signed.expiresIn });
  } catch (error) {
    next(error);
  }
});

export default router;
