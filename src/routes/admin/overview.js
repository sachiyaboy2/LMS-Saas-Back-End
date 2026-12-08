import { Router } from "express";
import { Academy, Subscription, User } from "../../models/index.js";
import { subscriptionIsActive } from "../../services/subscription.js";
import { daysLeft, iso } from "../../utils/dates.js";

const router = Router();

/** GET /api/admin/overview */
router.get("/", async (_req, res, next) => {
  try {
    const [pendingApplications, approvedAcademies, suspended, recent, subscriptions] =
      await Promise.all([
        Academy.countDocuments({ applicationStatus: "pending" }),
        Academy.find({ applicationStatus: "approved", suspended: { $ne: true } }).select("_id name slug"),
        Academy.countDocuments({ suspended: true }),
        Academy.find({ applicationStatus: "pending" }).sort({ createdAt: -1 }).limit(5),
        Subscription.find({}),
      ]);

    const subBy = new Map(subscriptions.map((s) => [String(s.academyId), s]));

    const activeAcademies = approvedAcademies.filter((academy) =>
      subscriptionIsActive(subBy.get(String(academy._id)))
    ).length;

    const soon = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const expiringSoon = subscriptions.filter(
      (subscription) =>
        subscriptionIsActive(subscription) && new Date(subscription.expiresAt) <= soon
    ).length;

    const owners = await User.find({
      _id: { $in: recent.map((a) => a.ownerId).filter(Boolean) },
    }).select("name email");
    const ownerBy = new Map(owners.map((o) => [String(o._id), o]));

    const upcomingExpirations = subscriptions
      .filter((subscription) => subscriptionIsActive(subscription))
      .sort((a, b) => new Date(a.expiresAt) - new Date(b.expiresAt))
      .slice(0, 5);

    const expiringAcademies = await Academy.find({
      _id: { $in: upcomingExpirations.map((s) => s.academyId) },
    }).select("name slug");
    const academyBy = new Map(expiringAcademies.map((a) => [String(a._id), a]));

    res.json({
      stats: { pendingApplications, activeAcademies, expiringSoon, suspended },
      recentApplications: recent.map((academy) => ({
        id: String(academy._id),
        name: academy.name,
        slug: academy.slug,
        ownerName: ownerBy.get(String(academy.ownerId))?.name || "",
        ownerEmail: ownerBy.get(String(academy.ownerId))?.email || "",
        createdAt: iso(academy.createdAt),
      })),
      upcomingExpirations: upcomingExpirations.map((subscription) => ({
        academyId: String(subscription.academyId),
        name: academyBy.get(String(subscription.academyId))?.name || "",
        slug: academyBy.get(String(subscription.academyId))?.slug || "",
        expiresAt: iso(subscription.expiresAt),
        daysLeft: daysLeft(subscription.expiresAt),
      })),
    });
  } catch (error) {
    next(error);
  }
});

export default router;
