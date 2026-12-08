import { Router } from "express";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import overview from "./overview.js";
import applications from "./applications.js";
import academies from "./academies.js";
import plans from "./plans.js";
import { auditRouter, settingsRouter } from "./platform.js";

const router = Router();

// Superadmin only. A superadmin has no academy and never gets student records.
router.use(requireAuth, requireRole("superadmin"));

router.use("/overview", overview);
router.use("/applications", applications);
router.use("/academies", academies);
router.use("/plans", plans);
router.use("/audit", auditRouter);
router.use("/settings", settingsRouter);

export default router;
