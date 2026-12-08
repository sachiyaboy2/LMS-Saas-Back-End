import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  startTestServer,
  client,
  makeAcademy,
  makeStudent,
  makeSuperadmin,
} from "./helpers.js";
import { Academy, Plan, User } from "../src/models/index.js";

let ctx;

beforeAll(async () => {
  ctx = await startTestServer();
});

afterAll(async () => {
  await ctx.stop();
});

const teacherBody = (slug) => ({
  name: "New Teacher",
  email: `${slug}@test.local`,
  password: "Password123",
  passwordConfirm: "Password123",
  phone: "0771234567",
  academyName: "New Academy",
  slug,
  subjects: ["Maths"],
});

describe("scenario 1 - teacher application lifecycle", () => {
  it("registers pending, is blocked, then works after approval and subscription", async () => {
    const anon = client(ctx.app);

    const plan = await Plan.create({ name: "Free test plan", annualPrice: 0 });
    const registered = await anon.post("/api/auth/register/teacher", {
      ...teacherBody("lifecycle-academy"),
      plan: { planId: plan.id, annualPrice: 0, currency: "LKR" },
    });
    expect(registered.status).toBe(201);
    expect(registered.body.academyStatus).toBe("pending");

    // Registration must NOT create a session.
    const meAfterRegister = await anon.get("/api/me");
    expect(meAfterRegister.status).toBe(401);

    const academy = await Academy.findOne({ slug: "lifecycle-academy" });
    expect(academy.applicationStatus).toBe("pending");

    const owner = await User.findOne({ email: "lifecycle-academy@test.local" });
    expect(owner.role).toBe("owner");
    expect(owner.status).toBe("pending");

    // Pending owner may sign in to see status, but the teacher API is blocked.
    const teacher = client(ctx.app);
    const login = await teacher.login("lifecycle-academy@test.local");
    expect(login.status).toBe(200);
    expect(login.body.academy.applicationStatus).toBe("pending");

    const blocked = await teacher.get("/api/teacher/courses");
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe("ACADEMY_NOT_APPROVED");

    // Admin approves the application.
    const adminUser = await makeSuperadmin();
    const admin = client(ctx.app);
    await admin.login(adminUser.email);

    const decision = await admin.post(`/api/admin/applications/${academy._id}/decision`, {
      decision: "approved",
      reviewId: academy.onboarding.reviewId,
    });
    expect(decision.status).toBe(200);
    expect(decision.body.ownerStatus).toBe("active");

    const active = await teacher.get("/api/me");
    expect(active.body.subscription.status).toBe("active");
    expect(active.body.subscription.planName).toBe("Free test plan");

    const renew = await admin.post(
      `/api/admin/academies/${academy._id}/subscription/renew`,
      { reference: "TEST-RENEW-1" }
    );
    expect(renew.status).toBe(200);

    const works = await teacher.get("/api/teacher/courses");
    expect(works.status).toBe(200);
    expect(Array.isArray(works.body)).toBe(true);
  });
});

describe("scenario 3 - student registration validation", () => {
  let academy;

  beforeAll(async () => {
    ({ academy } = await makeAcademy({ slug: "registration-academy" }));
  });

  const base = () => ({
    name: "Test Student",
    email: `reg-${Math.random().toString(36).slice(2)}@test.local`,
    password: "Password123",
    passwordConfirm: "Password123",
    phone: "0771234567",
    school: "Test School",
    exam: "AL",
    examYear: 2027,
    grade: 12,
    ageAtRegistration: 17,
    identityNumber: "200712345678",
    academySlug: "registration-academy",
  });

  it("rejects A/L without an identity number", async () => {
    const body = base();
    delete body.identityNumber;
    const res = await client(ctx.app).post("/api/auth/register/student", body);
    expect(res.status).toBe(400);
    expect(res.body.error.fields.identityNumber).toBeTruthy();
  });

  it("rejects A/L grade 10", async () => {
    const res = await client(ctx.app).post("/api/auth/register/student", { ...base(), grade: 10 });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.grade).toBeTruthy();
  });

  it("rejects O/L grade 13", async () => {
    const res = await client(ctx.app).post("/api/auth/register/student", {
      ...base(),
      exam: "OL",
      examYear: 2026,
      grade: 13,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.grade).toBeTruthy();
  });

  it("rejects an exam year outside the configured range", async () => {
    const res = await client(ctx.app).post("/api/auth/register/student", { ...base(), examYear: 2019 });
    expect(res.status).toBe(400);
  });

  it("rejects a duplicate email", async () => {
    const body = base();
    const first = await client(ctx.app).post("/api/auth/register/student", body);
    expect(first.status).toBe(201);
    expect(first.body.approvalStatus).toBe("pending");

    const second = await client(ctx.app).post("/api/auth/register/student", body);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("EMAIL_ALREADY_EXISTS");
  });

  it("ignores role, status and academyId sent by the client", async () => {
    const body = { ...base(), role: "superadmin", status: "active", academyId: String(academy._id) };
    const res = await client(ctx.app).post("/api/auth/register/student", body);
    expect(res.status).toBe(201);

    const created = await User.findOne({ email: body.email });
    expect(created.role).toBe("student");
    expect(created.studentProfile.approvalStatus).toBe("pending");
    expect(String(created.academyId)).toBe(String(academy._id));
  });

  it("rejects an unknown academy slug", async () => {
    const res = await client(ctx.app).post("/api/auth/register/student", {
      ...base(),
      academySlug: "no-such-academy",
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("ACADEMY_UNAVAILABLE");
  });
});

describe("scenario 4 - student approval gate", () => {
  it("gives a pending student a stable 403 code", async () => {
    const { academy } = await makeAcademy({ slug: "approval-gate" });
    const student = await makeStudent(academy._id, {
      profile: { approvalStatus: "pending", accessExpiresAt: null },
    });

    const api = client(ctx.app);
    const login = await api.login(student.email);
    expect(login.status).toBe(200);
    expect(login.body.user.student.approvalStatus).toBe("pending");

    const overview = await api.get("/api/student/overview");
    expect(overview.status).toBe(403);
    expect(overview.body.error.code).toBe("STUDENT_NOT_APPROVED");

    const courses = await api.get("/api/student/courses");
    expect(courses.status).toBe(403);
    expect(courses.body.error.code).toBe("STUDENT_NOT_APPROVED");
  });
});

describe("account settings", () => {
  it("PATCH /api/me changes name and phone but never role, email or status", async () => {
    const { academy } = await makeAcademy({ slug: "account-settings" });
    const student = await makeStudent(academy._id);

    const api = client(ctx.app);
    await api.login(student.email);

    const res = await api.patch("/api/me", {
      name: "Renamed Student",
      phone: "0779999999",
      role: "superadmin",
      email: "hacker@test.local",
      status: "disabled",
      academyId: null,
    });

    expect(res.status).toBe(200);
    expect(res.body.user.name).toBe("Renamed Student");
    expect(res.body.user.phone).toBe("0779999999");
    expect(res.body.user.role).toBe("student");
    expect(res.body.user.email).toBe(student.email);
    expect(res.body.user.status).toBe("active");

    const stored = await User.findById(student._id);
    expect(stored.role).toBe("student");
    expect(stored.email).toBe(student.email);
    expect(String(stored.academyId)).toBe(String(academy._id));
  });

  it("change-password verifies the current one, keeps this session and kills others", async () => {
    const { academy } = await makeAcademy({ slug: "change-password" });
    const student = await makeStudent(academy._id);

    const first = client(ctx.app);
    const second = client(ctx.app);
    await first.login(student.email);
    await second.login(student.email);

    const wrong = await first.post("/api/auth/change-password", {
      currentPassword: "NotThePassword",
      newPassword: "NewPassword123",
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe("CURRENT_PASSWORD_INVALID");

    const changed = await first.post("/api/auth/change-password", {
      currentPassword: "Password123",
      newPassword: "NewPassword123",
    });
    expect(changed.status).toBe(200);

    // This session survives.
    const stillIn = await first.get("/api/me");
    expect(stillIn.status).toBe(200);

    // The other session is invalidated by the sessionVersion bump.
    const kicked = await second.get("/api/me");
    expect(kicked.status).toBe(401);

    const oldPassword = await client(ctx.app).post("/api/auth/login", {
      email: student.email,
      password: "Password123",
    });
    expect(oldPassword.status).toBe(401);

    const newPassword = await client(ctx.app).post("/api/auth/login", {
      email: student.email,
      password: "NewPassword123",
    });
    expect(newPassword.status).toBe(200);
  });
});

describe("scenario 15 - health, ready and error shape", () => {
  it("health and ready answer 200 with the documented bodies", async () => {
    const api = client(ctx.app);
    const health = await api.get("/api/health");
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ ok: true });

    const ready = await api.get("/api/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.db).toBe("connected");
    expect(ready.body.storage).toBe("local-dev");
  });

  it("every error carries a stable code and a readable message", async () => {
    const api = client(ctx.app);

    const unauthenticated = await api.get("/api/student/overview");
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body.error.code).toBe("UNAUTHENTICATED");

    const missingCsrf = await api.agent.post("/api/auth/logout").send({});
    expect(missingCsrf.status).toBe(403);
    expect(missingCsrf.body.error.code).toBe("CSRF_HEADER_MISSING");

    const badOrigin = await api.agent
      .post("/api/auth/logout")
      .set("X-Zavlea", "1")
      .set("Origin", "https://evil.example.com")
      .send({});
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.error.code).toBe("ORIGIN_NOT_ALLOWED");

    const notFound = await api.get("/api/nope");
    expect(notFound.status).toBe(404);
    expect(notFound.body.error).toHaveProperty("code");
    expect(notFound.body.error).toHaveProperty("message");
    expect(notFound.body.error.stack).toBeUndefined();
  });
});
