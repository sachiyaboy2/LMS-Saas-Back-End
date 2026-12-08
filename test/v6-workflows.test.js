import { afterAll, beforeAll, expect, it } from "vitest";
import {
  startTestServer,
  client,
  makeAcademy,
  makeCourse,
  makeLesson,
  makeStudent,
  makeAssistant,
  makeSuperadmin,
} from "./helpers.js";
import { AccessRequest } from "../src/models/AccessRequest.js";
import { AuditEvent, Enrollment } from "../src/models/index.js";

let ctx;
beforeAll(async () => {
  ctx = await startTestServer();
  await Promise.all([AccessRequest.init(), AuditEvent.init()]);
});
afterAll(async () => {
  await ctx?.stop();
});

async function login(user) {
  const session = client(ctx.app);
  expect((await session.login(user.email)).status).toBe(200);
  return session;
}

it("shares one lesson with another exam year without opening the other lessons", async () => {
  const { academy, owner } = await makeAcademy();
  const course = await makeCourse(academy.id, owner.id, {
    examYear: 2028,
    fee: 0,
  });
  const shared = await makeLesson(academy.id, course.id, {
    title: "Shared lesson",
  });
  const unshared = await makeLesson(academy.id, course.id, {
    title: "Internal lesson",
  });
  const student = await makeStudent(academy.id, {
    profile: { examYear: 2027 },
  });
  const pupil = await login(student);
  const teacher = await login(owner);
  expect((await pupil.get("/api/student/courses")).body).toHaveLength(0);
  expect(
    (
      await teacher.patch("/api/teacher/lessons/" + shared.id, {
        sharedExamYears: [2027, 2029],
      })
    ).status,
  ).toBe(200);
  const catalog = await pupil.get("/api/student/courses");
  expect(catalog.body.map((row) => row.id)).toEqual([course.id]);
  expect(catalog.body[0].lessonCount).toBe(1);
  expect(
    (await pupil.get("/api/student/overview")).body.stats.availableCourses,
  ).toBe(1);
  expect(
    (await pupil.get("/api/student/courses/" + course.id)).body.lessonCount,
  ).toBe(1);
  expect(
    (await pupil.post("/api/student/enrollments", { courseId: course.id })).body
      .status,
  ).toBe("approved");
  expect(
    (await pupil.get("/api/student/learning/" + course.id)).body.lessons.map(
      (row) => row.id,
    ),
  ).toEqual([shared.id]);
  expect(
    (await pupil.get("/api/student/lessons/" + shared.id)).body.videos,
  ).toHaveLength(1);
  expect((await pupil.get("/api/student/lessons/" + unshared.id)).status).toBe(
    403,
  );
  await teacher.patch("/api/teacher/lessons/" + shared.id, {
    sharedExamYears: [],
  });
  expect((await pupil.get("/api/student/lessons/" + shared.id)).status).toBe(
    403,
  );
});

it("enforces assigned numeric limits even on concurrent course creation and allows edited limits", async () => {
  const { academy, owner } = await makeAcademy();
  const teacher = await login(owner);
  const admin = await login(await makeSuperadmin());
  const plan = await admin.post("/api/admin/plans", {
    name: "Limits test plan",
    annualPrice: 12000,
    features: ["Descriptions only"],
    maxCourses: 1,
    maxStudents: 0,
    maxAssistants: 0,
  });
  expect(plan.status).toBe(201);
  const renewed = await admin.post(
    "/api/admin/academies/" + academy.id + "/subscription/renew",
    { planId: plan.body.id, reference: "TEST-001" },
  );
  expect(renewed.status).toBe(200);
  expect(renewed.body.subscription.annualPrice).toBe(12000);
  expect(renewed.body.subscription.planId).toBe(plan.body.id);
  const draft = { subject: "Maths", exam: "AL", examYear: 2028, fee: 0 };
  const outcomes = await Promise.all(
    ["First draft", "Second draft"].map((title) =>
      teacher.post("/api/teacher/courses", { ...draft, title }),
    ),
  );
  expect(outcomes.map((row) => row.status).sort()).toEqual([201, 409]);
  expect(outcomes.find((row) => row.status === 409).body.error.code).toBe(
    "PLAN_LIMIT_REACHED",
  );
  expect(
    (
      await teacher.post("/api/teacher/assistants", {
        name: "Test assistant",
        email: "limit-assistant@test.local",
        password: "Password123",
      })
    ).body.error.code,
  ).toBe("PLAN_LIMIT_REACHED");
  const registered = await client(ctx.app).post("/api/auth/register/student", {
    academySlug: academy.slug,
    name: "New Student",
    email: "limit-student@test.local",
    password: "Password123",
    passwordConfirm: "Password123",
    phone: "0771234567",
    school: "Test school",
    exam: "AL",
    examYear: 2028,
    grade: 12,
    ageAtRegistration: 17,
    identityNumber: "200912345678",
  });
  expect(registered.body.error.code).toBe("PLAN_LIMIT_REACHED");
  expect(
    (await admin.patch("/api/admin/plans/" + plan.body.id, { maxCourses: 2 }))
      .status,
  ).toBe(200);
  expect(
    (
      await teacher.post("/api/teacher/courses", {
        ...draft,
        title: "Now allowed",
      })
    ).status,
  ).toBe(201);
  const list = await admin.get("/api/admin/academies");
  const listed = list.body.find((item) => item.id === academy.id);
  expect(listed.owner.email).toBe(owner.email);
  expect(listed.subscription.planName).toBe("Limits test plan");
  expect(listed.courseCount).toBe(2);
  expect(listed.limits.maxCourses).toBe(2);
});

it("lets assistants request but only the owner grant and review waivers", async () => {
  const { academy, owner } = await makeAcademy();
  const paid = await makeCourse(academy.id, owner.id, { fee: 1500 });
  const lesson = await makeLesson(academy.id, paid.id);
  const student = await makeStudent(academy.id);
  const assistant = await makeAssistant(academy.id);
  const pupil = await login(student);
  const helper = await login(assistant);
  const teacher = await login(owner);
  const request = {
    studentId: student.id,
    courseId: paid.id,
    reason: "Scholarship",
  };
  expect(
    (await helper.patch("/api/teacher/courses/" + paid.id, { fee: 0 })).status,
  ).toBe(403);
  expect(
    (await helper.post("/api/teacher/access-requests/grant", request)).status,
  ).toBe(403);
  const pending = await helper.post("/api/teacher/access-requests", request);
  expect(pending.status).toBe(201);
  expect(
    (await helper.post("/api/teacher/access-requests", request)).status,
  ).toBe(409);
  expect((await pupil.get("/api/student/lessons/" + lesson.id)).status).toBe(
    403,
  );
  const decision =
    "/api/teacher/access-requests/" + pending.body.id + "/decision";
  expect((await helper.post(decision, { decision: "approved" })).status).toBe(
    403,
  );
  expect((await teacher.post(decision, { decision: "approved" })).status).toBe(
    200,
  );
  const enrollment = await Enrollment.findOne({
    studentId: student.id,
    courseId: paid.id,
  });
  expect(enrollment.accessSource).toBe("waiver");
  expect(enrollment.paymentStatus).toBe("none");
  expect((await pupil.get("/api/student/lessons/" + lesson.id)).status).toBe(
    200,
  );
  expect(
    (
      await teacher.patch("/api/teacher/assistants/" + assistant.id, {
        name: "Renamed Assistant",
      })
    ).body.name,
  ).toBe("Renamed Assistant");
  expect(
    (await teacher.del("/api/teacher/assistants/" + assistant.id)).status,
  ).toBe(200);
  expect((await helper.get("/api/me")).status).toBe(401);
  expect((await teacher.get("/api/teacher/assistants")).body).toHaveLength(0);
});

it("returns a redacted platform audit and sets an automatic 90-day expiry", async () => {
  await AuditEvent.create([
    {
      action: "student.approval.approved",
      entityType: "User",
      actorRole: "owner",
      meta: { name: "PRIVATE TEST NAME" },
    },
    {
      action: "plan.created",
      entityType: "Plan",
      actorRole: "superadmin",
      meta: { reference: "PRIVATE TEST REF" },
    },
  ]);
  const admin = await login(await makeSuperadmin());
  const res = await admin.get("/api/admin/audit");
  expect(res.status).toBe(200);
  expect(res.body.some((row) => row.action === "plan.created")).toBe(
    true,
  );
  expect(
    res.body.every((row) =>
      ["Academy", "Plan", "Setting"].includes(row.entityType),
    ),
  ).toBe(true);
  expect(JSON.stringify(res.body)).not.toContain("PRIVATE TEST");
  expect(
    (await AuditEvent.collection.indexes()).some(
      (index) => index.expireAfterSeconds === 90 * 86400,
    ),
  ).toBe(true);
});
