import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Academy, Course, Plan, Subscription, User } from "../models/index.js";
import { conflict, forbidden } from "../utils/errors.js";

export function limitsFor(plan) {
  const starter = plan?.name === "Academy Starter";
  return {
    maxStudents:
      plan?.maxStudents === undefined && starter
        ? 100
        : (plan?.maxStudents ?? null),
    maxCourses:
      plan?.maxCourses === undefined && starter
        ? 5
        : (plan?.maxCourses ?? null),
    maxAssistants: plan?.maxAssistants ?? null,
  };
}

export async function planFor(subscription) {
  if (!subscription) return null;
  if (subscription.planId) return Plan.findById(subscription.planId);
  return Plan.findOne({ name: subscription.planName }).sort({ createdAt: 1 });
}

async function withWriteLock(Model, id, write) {
  const token = randomUUID();
  let locked;
  for (let attempt = 0; attempt < 25 && !locked; attempt += 1) {
    const now = new Date();
    locked = await Model.findOneAndUpdate(
      {
        _id: id,
        $or: [
          { "capacityLock.until": { $exists: false } },
          { "capacityLock.until": { $lte: now } },
        ],
      },
      {
        $set: {
          capacityLock: { token, until: new Date(now.getTime() + 60000) },
        },
      },
      { timestamps: false },
    );
    if (!locked) await delay(80);
  }
  if (!locked)
    throw conflict(
      "ACADEMY_BUSY",
      "Another academy change is in progress. Try again.",
    );
  try {
    return await write();
  } finally {
    await Model.updateOne(
      { _id: id, "capacityLock.token": token },
      { $unset: { capacityLock: 1 } },
      { timestamps: false },
    ).catch((error) =>
      console.error("[academy] could not release write lock", error.name),
    );
  }
}

export const withAcademyWriteLock = (id, write) => withWriteLock(Academy, id, write);
export const withStudentAccountLock = (id, write) => withWriteLock(User, id, write);

export function academyMutation(handler) {
  return (req, res, next) =>
    withAcademyWriteLock(req.user.academyId, async () => {
      if (req.user.role === "student" && !(await User.exists({
        _id: req.user._id, academyId: req.user.academyId,
        deletionPending: { $ne: true }, "studentProfile.approvalStatus": "approved",
      }))) throw forbidden("STUDENT_NOT_APPROVED", "This academy membership is no longer approved.");
      return handler(req, res, next);
    });
}

export async function withCapacity(academyId, resource, create) {
  return withAcademyWriteLock(academyId, async () => {
    await assertCapacity(academyId, resource);
    return create();
  });
}

export async function assertCapacity(academyId, resource) {
    const subscription = await Subscription.findOne({ academyId });
    const limits = limitsFor(
      (await planFor(subscription)) || { name: subscription?.planName },
    );
    const max = limits[resource];
    if (max !== null) {
      const count =
        resource === "maxCourses"
          ? await Course.countDocuments({
              academyId,
              status: { $ne: "archived" },
            })
          : await User.countDocuments(
              resource === "maxStudents"
                ? { academyId, role: "student" }
                : { academyId, role: "assistant", status: "active" },
            );
      if (count >= max) {
        const label = {
          maxStudents: "student accounts",
          maxCourses: "draft or published courses",
          maxAssistants: "active assistants",
        }[resource];
        throw conflict(
          "PLAN_LIMIT_REACHED",
          "This academy's plan allows " +
            max +
            " " +
            label +
            ". Contact the academy or platform administrator.",
        );
      }
    }
}
