import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  startTestServer,
  client,
  makeAcademy,
  makeStudent,
  makeCourse,
  makeEnrollment,
} from "./helpers.js";
import { Academy, Enrollment, Plan } from "../src/models/index.js";

let ctx;
let plan;

beforeAll(async () => {
  ctx = await startTestServer();
  const free = await Plan.create({ name: "Test plan", annualPrice: 0 });
  plan = { planId: free.id, annualPrice: 0, currency: "LKR" };
});

afterAll(async () => {
  await ctx.stop();
});

describe("scenario 2 - slug rules and rename", () => {
  it("rejects a duplicate slug at registration", async () => {
    await makeAcademy({ slug: "taken-slug" });

    const res = await client(ctx.app).post("/api/auth/register/teacher", {
      name: "Another Teacher",
      plan,
      email: "another@test.local",
      password: "Password123",
      passwordConfirm: "Password123",
      phone: "0771234567",
      academyName: "Another Academy",
      slug: "taken-slug",
      subjects: ["Maths"],
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("SLUG_ALREADY_EXISTS");
  });

  it("rejects reserved slugs", async () => {
    for (const slug of ["admin", "api", "login"]) {
      const res = await client(ctx.app).post("/api/auth/register/teacher", {
        name: "Reserved Teacher",
        plan,
        email: `reserved-${slug}@test.local`,
        password: "Password123",
        passwordConfirm: "Password123",
        phone: "0771234567",
        academyName: "Reserved Academy",
        slug,
        subjects: ["Maths"],
      });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("SLUG_RESERVED");
    }
  });

  it("rejects malformed slugs", async () => {
    for (const slug of ["ab", "Bad_Slug", "-lead", "trail-", "double--hyphen"]) {
      const res = await client(ctx.app).post("/api/auth/register/teacher", {
        name: "Bad Slug Teacher",
        plan,
        email: `bad-${Math.random().toString(36).slice(2)}@test.local`,
        password: "Password123",
        passwordConfirm: "Password123",
        phone: "0771234567",
        academyName: "Bad Slug Academy",
        slug,
        subjects: ["Maths"],
      });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
  });

  it("renaming preserves ids, ownership and enrollments, and updates the public lookup", async () => {
    const { academy, owner } = await makeAcademy({ slug: "before-rename" });
    const student = await makeStudent(academy._id);
    const course = await makeCourse(academy._id, owner._id);
    const enrollment = await makeEnrollment(academy._id, student._id, course._id);

    const beforePublic = await client(ctx.app).get("/api/public/academies/before-rename");
    expect(beforePublic.status).toBe(200);
    expect(beforePublic.body.slug).toBe("before-rename");

    const api = client(ctx.app);
    await api.login(owner.email);

    const renamed = await api.patch("/api/teacher/academy", { slug: "after-rename" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.slug).toBe("after-rename");
    expect(renamed.body.id).toBe(String(academy._id));
    expect(renamed.body.registrationUrl).toContain("/a/after-rename/register");

    // Ids and ownership untouched.
    const stored = await Academy.findById(academy._id);
    expect(String(stored._id)).toBe(String(academy._id));
    expect(String(stored.ownerId)).toBe(String(owner._id));

    // Enrollments untouched.
    const stillEnrolled = await Enrollment.findById(enrollment._id);
    expect(String(stillEnrolled._id)).toBe(String(enrollment._id));
    expect(String(stillEnrolled.studentId)).toBe(String(student._id));
    expect(String(stillEnrolled.academyId)).toBe(String(academy._id));

    // Public lookup follows the new slug, old slug is gone.
    const newPublic = await client(ctx.app).get("/api/public/academies/after-rename");
    expect(newPublic.status).toBe(200);
    expect(newPublic.body.id).toBe(String(academy._id));

    const oldPublic = await client(ctx.app).get("/api/public/academies/before-rename");
    expect(oldPublic.status).toBe(404);
  });

  it("refuses a rename onto another academy's slug", async () => {
    const { academy, owner } = await makeAcademy({ slug: "rename-source" });
    await makeAcademy({ slug: "rename-target" });

    const api = client(ctx.app);
    await api.login(owner.email);

    const res = await api.patch("/api/teacher/academy", { slug: "rename-target" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("SLUG_ALREADY_EXISTS");

    const stored = await Academy.findById(academy._id);
    expect(stored.slug).toBe("rename-source");
  });
});
