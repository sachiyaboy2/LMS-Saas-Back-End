import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  startTestServer,
  client,
  makeAcademy,
  makeStudent,
  makeCourse,
  makeLesson,
  makeEnrollment,
  makeSuperadmin,
} from "./helpers.js";
import { addOneYear, startOfTodayUtc } from "../src/utils/dates.js";
import { Subscription, User } from "../src/models/index.js";

let ctx;

beforeAll(async () => {
  ctx = await startTestServer();
});

afterAll(async () => {
  await ctx.stop();
});

describe("scenario 8 - grade locks", () => {
  it("G12 is blocked from a G13 lesson, allowed after a grant, blocked after revoke", async () => {
    const { academy, owner } = await makeAcademy({ slug: "grade-lock" });
    const student = await makeStudent(academy._id); // G12
    const course = await makeCourse(academy._id, owner._id);
    await makeEnrollment(academy._id, student._id, course._id);

    const g12 = await makeLesson(academy._id, course._id, { grade: 12, title: "G12 lesson" });
    const g13 = await makeLesson(academy._id, course._id, { grade: 13, title: "G13 lesson" });

    const studentApi = client(ctx.app);
    await studentApi.login(student.email);

    const allowed = await studentApi.get(`/api/student/lessons/${g12._id}`);
    expect(allowed.status).toBe(200);

    const blocked = await studentApi.get(`/api/student/lessons/${g13._id}`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe("GRADE_LOCKED");
    // Never leak a URL on a locked lesson.
    expect(JSON.stringify(blocked.body)).not.toContain("https://");

    // The learning list marks it locked without URLs.
    const learning = await studentApi.get(`/api/student/learning/${course._id}`);
    const lockedRow = learning.body.lessons.find((l) => l.id === String(g13._id));
    expect(lockedRow.locked).toBe(true);
    expect(lockedRow.lockReason).toBeTruthy();
    expect(JSON.stringify(learning.body)).not.toContain("youtube.com");

    // Teacher grants grade 13.
    const teacherApi = client(ctx.app);
    await teacherApi.login(owner.email);
    const grant = await teacherApi.patch(`/api/teacher/students/${student._id}/academics`, {
      allowedGrades: [13],
    });
    expect(grant.status).toBe(200);

    const nowAllowed = await studentApi.get(`/api/student/lessons/${g13._id}`);
    expect(nowAllowed.status).toBe(200);
    expect(nowAllowed.body.videos.length).toBeGreaterThan(0);

    // Revoke.
    const revoke = await teacherApi.patch(`/api/teacher/students/${student._id}/academics`, {
      allowedGrades: [],
    });
    expect(revoke.status).toBe(200);

    const blockedAgain = await studentApi.get(`/api/student/lessons/${g13._id}`);
    expect(blockedAgain.status).toBe(403);
    expect(blockedAgain.body.error.code).toBe("GRADE_LOCKED");
  });

  it("grade defaults follow the contract", async () => {
    const { academy, owner } = await makeAcademy({ slug: "grade-defaults" });
    const course = await makeCourse(academy._id, owner._id, { exam: "OL", examYear: 2026 });

    const g11 = await makeStudent(academy._id, {
      profile: { exam: "OL", examYear: 2026, grade: 11, identityNumber: "200912345678" },
    });
    await makeEnrollment(academy._id, g11._id, course._id);

    const lesson10 = await makeLesson(academy._id, course._id, { grade: 10, title: "G10" });
    const lesson11 = await makeLesson(academy._id, course._id, { grade: 11, title: "G11" });

    const api = client(ctx.app);
    await api.login(g11.email);

    // 11 -> {10, 11}
    expect((await api.get(`/api/student/lessons/${lesson10._id}`)).status).toBe(200);
    expect((await api.get(`/api/student/lessons/${lesson11._id}`)).status).toBe(200);

    // A grade 12 student does NOT get grade 13 by default.
    const g12 = await makeStudent(academy._id);
    const alCourse = await makeCourse(academy._id, owner._id);
    await makeEnrollment(academy._id, g12._id, alCourse._id);
    const al13 = await makeLesson(academy._id, alCourse._id, { grade: 13 });

    const api12 = client(ctx.app);
    await api12.login(g12.email);
    expect((await api12.get(`/api/student/lessons/${al13._id}`)).status).toBe(403);
  });
});

describe("scenario 11 - subscription, suspension and student expiry", () => {
  it("expiry blocks academy operations, renewal restores, suspension survives renewal", async () => {
    const { academy, owner, subscription } = await makeAcademy({
      slug: "expiry-academy",
      subscriptionExpiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });

    const teacherApi = client(ctx.app);
    await teacherApi.login(owner.email);

    const blocked = await teacherApi.get("/api/teacher/courses");
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe("SUBSCRIPTION_EXPIRED");

    // The owner can still read their subscription to see why.
    const subView = await teacherApi.get("/api/teacher/subscription");
    expect(subView.status).toBe(200);
    expect(subView.body.status).toBe("expired");

    const adminUser = await makeSuperadmin();
    const admin = client(ctx.app);
    await admin.login(adminUser.email);

    const renew = await admin.post(`/api/admin/academies/${academy._id}/subscription/renew`, {
      reference: "RENEW-A",
    });
    expect(renew.status).toBe(200);

    const restored = await teacherApi.get("/api/teacher/courses");
    expect(restored.status).toBe(200);

    // Suspend, then renew again: the suspension must survive.
    const suspend = await admin.patch(`/api/admin/academies/${academy._id}/suspension`, {
      suspended: true,
      reason: "Demo suspension",
    });
    expect(suspend.status).toBe(200);

    const blockedBySuspension = await teacherApi.get("/api/teacher/courses");
    expect(blockedBySuspension.status).toBe(403);
    expect(blockedBySuspension.body.error.code).toBe("ACADEMY_SUSPENDED");

    await admin.post(`/api/admin/academies/${academy._id}/subscription/renew`, {
      reference: "RENEW-B",
    });

    const stillSuspended = await teacherApi.get("/api/teacher/courses");
    expect(stillSuspended.status).toBe(403);
    expect(stillSuspended.body.error.code).toBe("ACADEMY_SUSPENDED");

    const stored = await Subscription.findOne({ academyId: academy._id });
    expect(stored.renewals.length).toBeGreaterThanOrEqual(2);
  });

  it("an Idempotency-Key returns the same renewal instead of adding another year", async () => {
    const { academy } = await makeAcademy({ slug: "renew-idempotent" });

    const adminUser = await makeSuperadmin();
    const admin = client(ctx.app);
    await admin.login(adminUser.email);

    const first = await admin.agent
      .post(`/api/admin/academies/${academy._id}/subscription/renew`)
      .set("X-Zavlea", "1")
      .set("Idempotency-Key", "key-abc")
      .send({ reference: "RENEW-KEY" });
    expect(first.status).toBe(200);
    expect(first.body.duplicate).toBe(false);

    const second = await admin.agent
      .post(`/api/admin/academies/${academy._id}/subscription/renew`)
      .set("X-Zavlea", "1")
      .set("Idempotency-Key", "key-abc")
      .send({ reference: "RENEW-KEY" });
    expect(second.status).toBe(200);
    expect(second.body.duplicate).toBe(true);
    expect(second.body.expiresAt).toBe(first.body.expiresAt);

    const stored = await Subscription.findOne({ academyId: academy._id });
    expect(stored.renewals.filter((r) => r.idempotencyKey === "key-abc")).toHaveLength(1);
  });

  it("renewal adds one calendar year and clamps Feb 29 to Feb 28", async () => {
    const { academy } = await makeAcademy({
      slug: "leap-academy",
      // Active subscription expiring on a leap day.
      subscriptionExpiresAt: new Date(Date.UTC(2028, 1, 29)),
    });

    const adminUser = await makeSuperadmin();
    const admin = client(ctx.app);
    await admin.login(adminUser.email);

    const res = await admin.post(`/api/admin/academies/${academy._id}/subscription/renew`, {
      reference: "LEAP",
    });
    expect(res.status).toBe(200);
    // 2029 is not a leap year.
    expect(res.body.expiresAt).toBe("2029-02-28T00:00:00.000Z");
  });

  it("student access expiry blocks lessons, and an extension restores them", async () => {
    const { academy, owner } = await makeAcademy({ slug: "student-expiry" });
    const student = await makeStudent(academy._id, {
      profile: { accessExpiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    });
    const course = await makeCourse(academy._id, owner._id);
    const lesson = await makeLesson(academy._id, course._id);
    await makeEnrollment(academy._id, student._id, course._id);

    const studentApi = client(ctx.app);
    await studentApi.login(student.email);

    const blocked = await studentApi.get(`/api/student/lessons/${lesson._id}`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe("ACCESS_EXPIRED");

    const enrollments = await studentApi.get("/api/student/enrollments");
    expect(enrollments.body[0].unavailableReason).toBe("ACCESS_EXPIRED");
    expect(enrollments.body[0].accessAvailable).toBe(false);

    const teacherApi = client(ctx.app);
    await teacherApi.login(owner.email);
    await teacherApi.patch(`/api/teacher/students/${student._id}/academics`, {
      accessExpiresAt: addOneYear(startOfTodayUtc()).toISOString(),
    });

    const restored = await studentApi.get(`/api/student/lessons/${lesson._id}`);
    expect(restored.status).toBe(200);
  });

  it("an approved enrollment stays visible with a reason when the course is archived", async () => {
    const { academy, owner } = await makeAcademy({ slug: "archived-visibility" });
    const student = await makeStudent(academy._id);
    const course = await makeCourse(academy._id, owner._id);
    await makeEnrollment(academy._id, student._id, course._id);

    const teacherApi = client(ctx.app);
    await teacherApi.login(owner.email);
    await teacherApi.del(`/api/teacher/courses/${course._id}`);

    const studentApi = client(ctx.app);
    await studentApi.login(student.email);

    const list = await studentApi.get("/api/student/enrollments");
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].status).toBe("approved");
    expect(list.body[0].unavailableReason).toBe("ARCHIVED");
    expect(list.body[0].accessAvailable).toBe(false);
  });
});
