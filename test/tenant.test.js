import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  startTestServer,
  client,
  makeAcademy,
  makeStudent,
  makeCourse,
  makeLesson,
  makeEnrollment,
} from "./helpers.js";
import { demoPdf } from "../src/utils/demoFiles.js";
import { Asset } from "../src/models/index.js";

let ctx;

beforeAll(async () => {
  ctx = await startTestServer();
});

afterAll(async () => {
  await ctx.stop();
});

describe("scenario 12 - tenant isolation", () => {
  it("cross-tenant reads are 404, never another academy's data", async () => {
    const a = await makeAcademy({ slug: "tenant-a" });
    const b = await makeAcademy({ slug: "tenant-b" });

    const courseA = await makeCourse(a.academy._id, a.owner._id, { title: "Academy A course" });
    const lessonA = await makeLesson(a.academy._id, courseA._id, { title: "Academy A lesson" });
    const studentA = await makeStudent(a.academy._id);
    const enrollmentA = await makeEnrollment(a.academy._id, studentA._id, courseA._id);

    const teacherB = client(ctx.app);
    await teacherB.login(b.owner.email);

    // Another academy's course, lesson, student and enrollment are all invisible.
    expect((await teacherB.get(`/api/teacher/courses/${courseA._id}`)).status).toBe(404);
    expect((await teacherB.get(`/api/teacher/courses/${courseA._id}/lessons`)).status).toBe(404);
    expect((await teacherB.get(`/api/teacher/students/${studentA._id}`)).status).toBe(404);
    expect((await teacherB.get(`/api/teacher/enrollments/${enrollmentA._id}`)).status).toBe(404);

    const patch = await teacherB.patch(`/api/teacher/courses/${courseA._id}`, { title: "stolen" });
    expect(patch.status).toBe(404);

    const del = await teacherB.del(`/api/teacher/courses/${courseA._id}`);
    expect(del.status).toBe(404);

    // Their own list contains only their own courses.
    const list = await teacherB.get("/api/teacher/courses");
    expect(list.status).toBe(200);
    expect(list.body.every((course) => course.title !== "Academy A course")).toBe(true);
  });

  it("never returns another academy's receipt URL", async () => {
    const a = await makeAcademy({ slug: "receipt-a" });
    const b = await makeAcademy({ slug: "receipt-b" });

    const studentA = await makeStudent(a.academy._id);
    const courseA = await makeCourse(a.academy._id, a.owner._id, { fee: 1000 });
    const enrollmentA = await makeEnrollment(a.academy._id, studentA._id, courseA._id, {
      status: "pending",
      paymentStatus: "none",
    });

    const studentApi = client(ctx.app);
    await studentApi.login(studentA.email);
    const upload = await studentApi.postFile(
      `/api/student/enrollments/${enrollmentA._id}/payments`,
      "receipt",
      demoPdf(),
      "slip.pdf",
      { amount: "1000" }
    );
    expect(upload.status).toBe(201);

    const asset = await Asset.findOne({ academyId: a.academy._id, kind: "receipt" });
    expect(asset).toBeTruthy();

    // The owner of academy B asks for academy A's receipt.
    const teacherB = client(ctx.app);
    await teacherB.login(b.owner.email);
    const crossTenant = await teacherB.get(`/api/assets/${asset._id}/url`);
    expect(crossTenant.status).toBe(404);
    expect(JSON.stringify(crossTenant.body)).not.toContain("http");

    // A student from academy B cannot read it either.
    const studentB = await makeStudent(b.academy._id);
    const studentBApi = client(ctx.app);
    await studentBApi.login(studentB.email);
    expect((await studentBApi.get(`/api/assets/${asset._id}/url`)).status).toBe(404);

    // The rightful owner and the owning teacher can.
    const ownerA = client(ctx.app);
    await ownerA.login(a.owner.email);
    const allowed = await ownerA.get(`/api/assets/${asset._id}/url`);
    expect(allowed.status).toBe(200);
    expect(allowed.body.url).toBeTruthy();
    expect(allowed.body.expiresIn).toBeGreaterThan(0);
  });

  it("a superadmin has no academy and gets no student private records", async () => {
    const { makeSuperadmin } = await import("./helpers.js");
    const admin = await makeSuperadmin();
    const api = client(ctx.app);
    await api.login(admin.email);

    const me = await api.get("/api/me");
    expect(me.status).toBe(200);
    expect(me.body.academy).toBeNull();
    expect(me.body.subscription).toBeNull();
    expect(me.body.user.student).toBeUndefined();

    // Platform pages work.
    expect((await api.get("/api/admin/overview")).status).toBe(200);
    expect((await api.get("/api/admin/academies")).status).toBe(200);

    // Academy-scoped teacher endpoints do not.
    expect((await api.get("/api/teacher/students")).status).toBe(403);
  });

  it("identity numbers never appear in lists, overviews or enrollments", async () => {
    const { academy, owner } = await makeAcademy({ slug: "privacy-academy" });
    const student = await makeStudent(academy._id, {
      profile: { identityNumber: "199912341234" },
    });
    const course = await makeCourse(academy._id, owner._id);
    await makeEnrollment(academy._id, student._id, course._id);

    const api = client(ctx.app);
    await api.login(owner.email);

    const list = await api.get("/api/teacher/students");
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain("199912341234");
    expect(list.body[0].identityMasked).toBe("1999****1234");
    expect(list.body[0].identityNumber).toBeUndefined();

    const overview = await api.get("/api/teacher/overview");
    expect(JSON.stringify(overview.body)).not.toContain("199912341234");

    const enrollments = await api.get("/api/teacher/enrollments");
    expect(JSON.stringify(enrollments.body)).not.toContain("199912341234");

    const audit = await api.get("/api/teacher/audit");
    expect(JSON.stringify(audit.body)).not.toContain("199912341234");

    // Only the single-student owner endpoint may return it.
    const detail = await api.get(`/api/teacher/students/${student._id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.identityNumber).toBe("199912341234");
  });
});
