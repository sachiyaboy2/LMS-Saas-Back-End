import { Router } from "express";
import {
  requireAuth,
  requireRole,
  requireOwner,
  requireAcademyOperational,
} from "../../middleware/auth.js";
import overview from "./overview.js";
import courses from "./courses.js";
import classes from "./classes.js";
import lessons from "./lessons.js";
import accessRequests from "./accessRequests.js";
import students from "./students.js";
import enrollments from "./enrollments.js";
import payments from "./payments.js";
import assistants from "./assistants.js";
import academy from "./academy.js";
import subscription from "./subscription.js";
import audit from "./audit.js";

const router = Router();

router.use(requireAuth, requireRole("owner", "assistant"));

/**
 * Assistants can manage teaching content and limited student details.
 * Student academic access, payments and oversight stay owner-only.
 */
const operational = [requireAcademyOperational];

router.use("/courses", ...operational, courses);
router.use("/classes", ...operational, classes);
router.use("/lessons", ...operational, lessons);

router.use("/overview", requireOwner, ...operational, overview);
router.use("/students", ...operational, students);
router.use("/access-requests", ...operational, accessRequests);
router.use("/enrollments", requireOwner, ...operational, enrollments);
router.use("/payments", requireOwner, ...operational, payments);
router.use("/assistants", requireOwner, ...operational, assistants);
router.use("/audit", requireOwner, ...operational, audit);

// Readable while expired so the owner can see the reason; writes are blocked.
router.use("/subscription", requireOwner, subscription);
router.use("/academy", requireOwner, academy);

export default router;
