import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it } from "vitest";
import { client, makeAcademy, makeCourse, makeStudent, startTestServer } from "./helpers.js";
import { User } from "../src/models/index.js";

let ctx;
beforeAll(async () => { ctx = await startTestServer(); });
afterAll(async () => { await ctx?.stop(); });

const credentials = { email: "same-student@test.local", password: "Password123" };
const profile = {
  name: "Test Student",
  phone: "0771234567",
  school: "Test School",
  exam: "AL",
  examYear: 2028,
  grade: 12,
  ageAtRegistration: 17,
  identityNumber: "200912345678",
};

it("keeps existing sign-in and course access, and links three academies using one login", async () => {
  const a = await makeAcademy({ slug: "first-academy" });
  const b = await makeAcademy({ slug: "second-academy" });
  const c = await makeAcademy({ slug: "third-academy" });
  const outsider = await makeAcademy({ slug: "other-academy" });
  const first = await makeStudent(a.academy.id, { email: credentials.email, profile });

  // Simulate an existing V7 database, then run the actual upgrade script.
  await User.collection.updateOne({ _id: first._id }, { $unset: { studentAccountId: 1 } });
  await User.collection.createIndex({ email: 1 }, { name: "email_1", unique: true });
  const migrate = () => promisify(execFile)(process.execPath, ["migrate.js"], {
    env: { ...process.env, MONGODB_URI: ctx.mongod.getUri() },
  });
  expect((await migrate()).stdout).toContain("applied 004 student-academy-memberships");
  expect((await migrate()).stdout).toContain("skip 004 student-academy-memberships");
  expect((await User.collection.indexes()).map((index) => index.name)).not.toContain("email_1");

  const firstCourse = await makeCourse(a.academy.id, a.owner.id, { exam: "AL", examYear: 2028, title: "Academy A course" });
  const api = client(ctx.app);
  const login = await api.post("/api/auth/login", credentials);
  expect(login.body.user.id).toBe(first.id);
  expect((await api.get("/api/me")).headers["set-cookie"]).toBeUndefined();
  expect((await api.get("/api/student/courses")).body.map((course) => course.id)).toContain(firstCourse.id);

  const anonymous = client(ctx.app);
  expect((await anonymous.post("/api/auth/register/membership", { ...profile, academySlug: b.academy.slug })).status).toBe(401);

  const join = (academy) => api.post("/api/auth/register/membership", { ...profile, academySlug: academy.slug });
  expect((await join(b.academy)).status).toBe(201);
  expect((await join(b.academy)).body.error.code).toBe("ACADEMY_ALREADY_JOINED");
  expect((await join(c.academy)).status).toBe(201);
  expect(await User.countDocuments({ email: credentials.email })).toBe(3);
  expect((await api.get("/api/student/academies")).body).toHaveLength(3);

  const switchTo = (academy) => api.post("/api/student/academies/switch", { academySlug: academy.slug });
  expect((await switchTo(outsider.academy)).status).toBe(404);
  expect((await switchTo(c.academy)).body.academy.slug).toBe(c.academy.slug);
  expect((await api.get("/api/student/courses")).body.error.code).toBe("STUDENT_NOT_APPROVED");
  expect((await switchTo(a.academy)).body.user.id).toBe(first.id);
  expect((await api.get("/api/student/courses").set("X-Zavlea-Academy", c.academy.id)).body.error.code).toBe("ACADEMY_CHANGED");

  const pending = await User.findOne({ academyId: b.academy.id, email: credentials.email });
  const teacher = client(ctx.app);
  await teacher.login(b.owner.email);
  expect((await teacher.patch(`/api/teacher/students/${pending.id}/approval`, { status: "approved" })).status).toBe(200);
  const loginB = await api.post("/api/auth/login", { ...credentials, academySlug: b.academy.slug });
  expect(loginB.body.user.id).toBe(pending.id);
  expect((await api.get(`/api/student/courses/${firstCourse.id}`)).status).toBe(404);

  const otherTab = client(ctx.app);
  await otherTab.post("/api/auth/login", { ...credentials, academySlug: c.academy.slug });
  expect((await api.post("/api/auth/change-password", { currentPassword: credentials.password, newPassword: "NewPass4321" })).status).toBe(200);
  expect((await api.get("/api/me")).body.academy.slug).toBe(b.academy.slug);
  expect((await otherTab.get("/api/me")).status).toBe(401);
  expect((await anonymous.post("/api/auth/login", { ...credentials, password: "NewPass4321" })).status).toBe(200);
}, 60000);

it("treats a deleted session touch as a no-op without recreating it", async () => {
  const store = ctx.app.locals.sessionStore;
  await new Promise((resolve, reject) => {
    store.touch("expired-test-session", { cookie: { expires: new Date(Date.now() + 60000) } }, (error) =>
      error ? reject(error) : resolve(),
    );
  });
  const session = await new Promise((resolve, reject) => {
    store.get("expired-test-session", (error, data) => error ? reject(error) : resolve(data));
  });
  expect(session).toBeNull();
});
