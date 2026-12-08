import { beforeAll, afterAll, expect, it } from "vitest";
import { Academy, Asset, AuditEvent, ClassBatch, Course, Enrollment, Lesson, PaymentSubmission, Subscription, User } from "../src/models/index.js";
import { client, makeAcademy, makeAssistant, makeCourse, makeEnrollment, makeLesson, makeStudent, makeSuperadmin, startTestServer } from "./helpers.js";
import { BUCKETS, buildAssetPath } from "../src/services/storage.js";
import { demoPng } from "../src/utils/demoFiles.js";

let ctx;
beforeAll(async () => { ctx = await startTestServer(); });
afterAll(async () => { await ctx?.stop(); });

const ownerApi = async (owner) => {
  const api = client(ctx.app);
  await api.login(owner.email);
  return api;
};

it("removes and restores course access without changing a reviewed payment", async () => {
  const { academy, owner } = await makeAcademy();
  const course = await makeCourse(academy.id, owner.id, { fee: 1500 });
  const lesson = await makeLesson(academy.id, course.id, { topic: "Civil" });
  const student = await makeStudent(academy.id);
  const enrollment = await makeEnrollment(academy.id, student.id, course.id, { paymentStatus: "approved" });
  const api = await ownerApi(owner);
  const studentApi = await ownerApi(student);
  const path = `/api/teacher/enrollments/${enrollment.id}`;
  expect((await studentApi.get(`/api/student/lessons/${lesson.id}`)).status).toBe(200);
  expect((await api.patch(path + "/access", { enabled: false, reason: "Class change" })).body.status).toBe("revoked");
  expect((await api.post(path + "/approve", {})).body.error.code).toBe("ACCESS_REVOKED");
  const learning = await studentApi.get("/api/student/learning");
  expect(learning.body[0]).toMatchObject({ unavailableReason: "ACCESS_REVOKED", categoryCounts: { theory: 1 } });
  expect((await studentApi.get(`/api/student/lessons/${lesson.id}`)).body.error.code).toBe("ACCESS_REVOKED");
  expect((await Enrollment.findById(enrollment.id)).paymentStatus).toBe("approved");
  expect((await api.patch(path + "/access", { enabled: true })).body.status).toBe("approved");
  expect((await studentApi.get(`/api/student/learning/${course.id}`)).body.lessons[0].topic).toBe("Civil");
});

it("deletes course records and their uploaded receipts, with owner and academy scoping", async () => {
  const { academy, owner } = await makeAcademy();
  const a = await makeAssistant(academy.id);
  const { owner: other } = await makeAcademy();
  const course = await makeCourse(academy.id, owner.id);
  const student = await makeStudent(academy.id);
  const enrollment = await makeEnrollment(academy.id, student.id, course.id);
  await makeLesson(academy.id, course.id);
  await ClassBatch.create({ academyId: academy.id, courseId: course.id, name: "Batch" });
  const path = buildAssetPath("receipt", academy.id, "png");
  const png = demoPng();
  await ctx.storage.upload(BUCKETS.receipts, path, png, "image/png");
  const asset = await Asset.create({ academyId: academy.id, ownerId: student.id, kind: "receipt",
    bucket: BUCKETS.receipts, path, mime: "image/png", size: png.length });
  await PaymentSubmission.create({ academyId: academy.id, studentId: student.id,
    courseId: course.id, enrollmentId: enrollment.id, amount: 100, assetId: asset.id });
  const endpoint = `/api/teacher/courses/${course.id}/permanent`;
  expect((await (await ownerApi(a)).del(endpoint)).status).toBe(403);
  expect((await (await ownerApi(other)).del(endpoint)).status).toBe(404);
  const api = await ownerApi(owner);
  expect((await api.del(endpoint)).status).toBe(200);
  expect(await Course.findById(course.id)).toBeNull();
  for (const model of [ClassBatch, Lesson, Enrollment, PaymentSubmission]) {
    expect(await model.countDocuments({ courseId: course.id })).toBe(0);
  }
  expect(await Asset.findById(asset.id)).toBeNull();
  const { url } = await ctx.storage.signedUrl(BUCKETS.receipts, path);
  const signed = new URL(url);
  expect((await client(ctx.app).get(signed.pathname + signed.search)).status).toBe(404);
  expect(await User.findById(student.id)).not.toBeNull();
});

it("deletes a student from one academy while preserving their other academy login", async () => {
  const a = await makeAcademy();
  const b = await makeAcademy();
  const first = await makeStudent(a.academy.id);
  const userApi = await ownerApi(first);
  const joined = await userApi.post("/api/auth/register/membership", {
    academySlug: b.academy.slug, name: first.name, phone: "0771234567", school: "Test School",
    exam: "AL", examYear: 2028, grade: 12, ageAtRegistration: 17, identityNumber: "200912345678",
  });
  expect(joined.status).toBe(201);
  const second = await User.findOne({ academyId: b.academy.id, role: "student" });
  const mentor = await ownerApi(a.owner);
  expect((await mentor.del(`/api/teacher/students/${first.id}`)).status).toBe(200);
  expect(await User.findOne({ _id: first.id, academyId: a.academy.id })).toBeNull();
  const anchor = await User.findById(first.id);
  expect(anchor.studentProfile).toBeUndefined();
  expect((await userApi.get("/api/me")).status).toBe(401);
  expect((await userApi.login(first.email)).body.academy.slug).toBe(b.academy.slug);
  expect((await (await ownerApi(b.owner)).del(`/api/teacher/students/${second.id}`)).status).toBe(200);
  expect(await User.countDocuments({ email: first.email })).toBe(0);
});

it("publishes support contacts, redacts platform audit, and only lets admin delete rejected academies", async () => {
  const admin = await ownerApi(await makeSuperadmin());
  expect((await admin.patch("/api/admin/settings", { supportEmail: "help@example.com", supportWhatsApp: "+94771234567" })).status).toBe(200);
  expect((await client(ctx.app).get("/api/public/support")).body).toEqual({
    supportEmail: "help@example.com", supportWhatsApp: "+94771234567",
  });
  await AuditEvent.create({ action: "subscription.renewed", meta: { private: true } });
  await AuditEvent.create({ action: "academy.branding.updated" });
  const audit = (await admin.get("/api/admin/audit")).body;
  expect(audit.some((event) => event.action === "subscription.renewed")).toBe(true);
  expect(audit.some((event) => event.action === "academy.branding.updated")).toBe(false);
  expect(audit.some((event) => event.meta)).toBe(false);
  const pending = await makeAcademy({ applicationStatus: "pending", withSubscription: false });
  const path = `/api/admin/applications/${pending.academy.id}`;
  expect((await admin.del(path)).status).toBe(409);
  expect((await (await ownerApi(pending.owner)).del(path)).status).toBe(403);
  expect((await admin.post(path + "/decision", { decision: "rejected", reason: "Request withdrawn" })).status).toBe(200);
  expect((await admin.del(path)).status).toBe(200);
  expect(await Academy.findById(pending.academy.id)).toBeNull();
  expect(await User.findById(pending.owner.id)).toBeNull();
  expect(await Subscription.exists({ academyId: pending.academy.id })).toBeNull();
});

it("rejects nonpublic logo links and keeps ordinary logo uploads in the branding bucket", async () => {
  const { academy, owner } = await makeAcademy();
  const api = await ownerApi(owner);
  const logo = "/api/teacher/academy/logo";
  const invalid = await api.post(logo + "/import", { url: "http://localhost/logo.png" });
  expect(invalid.body.error.code).toBe("LOGO_URL_INVALID");
  const result = await api.postFile(logo, "logo", demoPng(), "branding.png");
  expect(result.status).toBe(200);
  expect(result.body.publicUrl).toBe(`http://localhost:5173/a/${academy.slug}`);
  const asset = await Asset.findOne({ academyId: academy.id, kind: "logo" });
  expect(asset.bucket).toBe(BUCKETS.branding);
});
