import { Router } from "express";
import { requireStudent, requireStudentApproved } from "../../middleware/auth.js";
import overview from "./overview.js";
import courses from "./courses.js";
import enrollments from "./enrollments.js";
import payments from "./payments.js";
import learning from "./learning.js";
import lessons from "./lessons.js";
import profile from "./profile.js";

const router = Router();

router.use(requireStudent);

// Profile stays reachable while pending so the student can see their status.
router.use("/profile", profile);

// Everything else needs an approved student account.
router.use(requireStudentApproved);
router.use("/overview", overview);
router.use("/courses", courses);
router.use("/enrollments", enrollments);
router.use("/payments", payments);
router.use("/learning", learning);
router.use("/lessons", lessons);

export default router;
