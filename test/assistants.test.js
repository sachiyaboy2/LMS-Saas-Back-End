import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  startTestServer,
  client,
  makeAcademy,
  makeAssistant,
  makeStudent,
  makeCourse,
  makeEnrollment,
} from "./helpers.js";
import { demoPdf } from "../src/utils/demoFiles.js";
import { User } from "../src/models/index.js";

let ctx;

beforeAll(async () => {
  ctx = await startTestServer();
});

afterAll(async () => {
  await ctx.stop();
});

describe("scenario 9 - assistant permissions", () => {
  it("may manage teaching content and basic student data, with owner-only decisions enforced", async () => {
    const { academy, owner } = await makeAcademy({ slug: "assistant-scope" });
    const assistant = await makeAssistant(academy._id);
    const course = await makeCourse(academy._id, owner._id);

    const api = client(ctx.app);
    await api.login(assistant.email);

    // Allowed: courses, classes, lessons.
    const courses = await api.get("/api/teacher/courses");
    expect(courses.status).toBe(200);

    const createdCourse = await api.post("/api/teacher/courses", {
      title: "Assistant course",
      subject: "Maths",
      exam: "AL",
      examYear: 2027,
      description: "Made by an assistant",
      fee: 0,
      coverTone: "violet",
    });
    expect(createdCourse.status).toBe(201);

    const createdClass = await api.post(`/api/teacher/courses/${course._id}/classes`, {
      name: "Assistant class",
      scheduleText: "Monday 5pm",
    });
    expect(createdClass.status).toBe(201);

    const createdLesson = await api.post(`/api/teacher/courses/${course._id}/lessons`, {
      title: "Assistant lesson",
      description: "Made by an assistant",
      grade: 12,
      term: 1,
      category: "theory",
    });
    expect(createdLesson.status).toBe(201);

    const student = await makeStudent(academy._id);
    expect((await api.get("/api/teacher/students")).status).toBe(200);
    const updated = await api.patch(`/api/teacher/students/${student.id}/details`, { name:"Edited by assistant", school:"Test school", phone:"0779876543" });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe("Edited by assistant");
    // Restricted operations stay owner-only.
    const forbidden = [
      ["get", `/api/teacher/students/${student.id}`],
      ["patch", `/api/teacher/students/${student.id}/academics`, {grade:13}],
      ["get", "/api/teacher/overview"],
      ["get", "/api/teacher/enrollments"],
      ["get", "/api/teacher/assistants"],
      ["get", "/api/teacher/audit"],
      ["get", "/api/teacher/subscription"],
      ["get", "/api/teacher/academy"],
      ["patch", "/api/teacher/academy", { tagline: "hijacked" }],
      ["post", "/api/teacher/assistants", { name: "X", email: "x@test.local", password: "Password123" }],
    ];

    for (const [method, url, body] of forbidden) {
      const res = method === "get" ? await api.get(url) : await api[method](url, body);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("ASSISTANT_FORBIDDEN");
    }
  });

  it("cannot read a student's receipt", async () => {
    const { academy, owner } = await makeAcademy({ slug: "assistant-receipt" });
    const assistant = await makeAssistant(academy._id);
    const student = await makeStudent(academy._id);
    const course = await makeCourse(academy._id, owner._id, { fee: 1000 });
    const enrollment = await makeEnrollment(academy._id, student._id, course._id, {
      status: "pending",
      paymentStatus: "none",
    });

    const studentApi = client(ctx.app);
    await studentApi.login(student.email);
    const upload = await studentApi.postFile(
      `/api/student/enrollments/${enrollment._id}/payments`,
      "receipt",
      demoPdf(),
      "slip.pdf",
      { amount: "1000" }
    );
    expect(upload.status).toBe(201);

    // Find the asset through the owner's enrollment detail.
    const ownerApi = client(ctx.app);
    await ownerApi.login(owner.email);
    const detail = await ownerApi.get(`/api/teacher/enrollments/${enrollment._id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.payments[0].receiptUrl).toBeTruthy();

    // The assistant cannot list enrollments at all.
    const assistantApi = client(ctx.app);
    await assistantApi.login(assistant.email);
    const blocked = await assistantApi.get(`/api/teacher/enrollments/${enrollment._id}`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe("ASSISTANT_FORBIDDEN");
  });
});

describe("scenario 10 - disabling an assistant", () => {
  it("invalidates their existing session immediately", async () => {
    const { academy, owner } = await makeAcademy({ slug: "assistant-disable" });
    const assistant = await makeAssistant(academy._id);

    const assistantApi = client(ctx.app);
    await assistantApi.login(assistant.email);
    expect((await assistantApi.get("/api/teacher/courses")).status).toBe(200);

    const ownerApi = client(ctx.app);
    await ownerApi.login(owner.email);

    const disabled = await ownerApi.patch(`/api/teacher/assistants/${assistant._id}`, {
      status: "disabled",
    });
    expect(disabled.status).toBe(200);

    const afterDisable = await assistantApi.get("/api/teacher/courses");
    expect(afterDisable.status).toBe(401);

    const stored = await User.findById(assistant._id);
    expect(stored.status).toBe("disabled");
    expect(stored.sessionVersion).toBe(2);

    // They cannot sign in again while disabled.
    const relogin = await client(ctx.app).post("/api/auth/login", {
      email: assistant.email,
      password: "Password123",
    });
    expect(relogin.status).toBe(401);
  });

  it("a password reset also invalidates existing sessions", async () => {
    const { academy, owner } = await makeAcademy({ slug: "assistant-reset" });
    const assistant = await makeAssistant(academy._id);

    const assistantApi = client(ctx.app);
    await assistantApi.login(assistant.email);

    const ownerApi = client(ctx.app);
    await ownerApi.login(owner.email);

    const reset = await ownerApi.post(`/api/teacher/assistants/${assistant._id}/reset-password`, {
      password: "BrandNew123",
    });
    expect(reset.status).toBe(200);

    expect((await assistantApi.get("/api/teacher/courses")).status).toBe(401);

    const withNew = await client(ctx.app).post("/api/auth/login", {
      email: assistant.email,
      password: "BrandNew123",
    });
    expect(withNew.status).toBe(200);
  });
});
