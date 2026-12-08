import { Router } from "express";
import { notFound } from "../utils/errors.js";

const router = Router();

/**
 * Dev-only file serving for the local disk storage adapter.
 * These routes exist only when Supabase is NOT configured and NODE_ENV is not
 * production. They are clearly labelled dev-only and are never a substitute
 * for Supabase Storage.
 */
export default function devAssetRoutes(req, res, next) {
  const storage = req.app.locals.storage;
  if (storage?.mode !== "local-dev") return next();
  return router(req, res, next);
}

/** Signed, short-lived link to a private dev file. */
router.get("/dev-assets/:token", async (req, res, next) => {
  try {
    const storage = req.app.locals.storage;
    if (typeof storage.readSigned !== "function") {
      throw notFound("NOT_FOUND", "Not available.");
    }

    const { buffer, path: objectPath } = await storage.readSigned(req.params.token);
    const ext = objectPath.split(".").pop();
    const mime =
      { png: "image/png", jpg: "image/jpeg", pdf: "application/pdf", webp: "image/webp" }[ext] ||
      "application/octet-stream";

    res.setHeader("Content-Type", mime);
    res.setHeader("Cache-Control", "no-store");
    res.send(buffer);
  } catch (error) {
    next(error);
  }
});

/** Public branding files (logos) in dev. */
router.get("/dev-public/:bucket/*objectPath", async (req, res, next) => {
  try {
    const storage = req.app.locals.storage;
    if (typeof storage.readPublic !== "function") {
      throw notFound("NOT_FOUND", "Not available.");
    }

    const parts = req.params.objectPath;
    const objectPath = Array.isArray(parts) ? parts.join("/") : String(parts || "");
    const buffer = await storage.readPublic(req.params.bucket, objectPath);

    const ext = objectPath.split(".").pop();
    const mime =
      { png: "image/png", jpg: "image/jpeg", pdf: "application/pdf", webp: "image/webp" }[ext] ||
      "application/octet-stream";

    res.setHeader("Content-Type", mime);
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.send(buffer);
  } catch (error) {
    next(error);
  }
});
