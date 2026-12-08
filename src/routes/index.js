import { Router } from "express";
import publicRoutes from "./public.js";
import authRoutes from "./auth.js";
import studentRoutes from "./student/index.js";
import teacherRoutes from "./teacher/index.js";
import teacherApplication from "./teacherApplication.js";
import adminRoutes from "./admin/index.js";
import assetRoutes from "./assets.js";
import devAssetRoutes from "./devAssets.js";

const router = Router();

// public.js owns /health, /ready and /public/*.
router.use("/", publicRoutes);
router.use("/", authRoutes);
router.use("/student", studentRoutes);
router.use("/teacher/application", teacherApplication);
router.use("/teacher", teacherRoutes);
router.use("/admin", adminRoutes);
router.use("/assets", assetRoutes);

// Local-dev storage only. Never mounted when Supabase is configured.
router.use("/", devAssetRoutes);

export default router;
