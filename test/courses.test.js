import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  startTestServer,
  client,
  makeAcademy,
  makeStudent,
  makeCourse,
  makeLesson,
} from "./helpers.js";

let ctx;

beforeAll(async () => {
  ctx = await startTestServer();
});

afterAll(async () => {
  await ctx.stop();
});

describe("scenario 5 - cohort filtering and count consistency", () => {
  it("shows only the student's exam and year, and the overview count equals the list length", async () => {
    const { academy, owner } = await makeAcademy({ slug: "cohort-academy" });
    const student = await makeStudent(academy._id); // AL 2027 G12

    // Matching cohort.
    const matching = [];
    for (let i = 0; i < 3; i += 1) {
      const course = await makeCourse(academy._id, owner._id, { title: `AL 2027 course ${i}` });
      await makeLesson(academy._id, course._id);
      matching.push(course);
    }

    // Wrong year, wrong exam, draft, archived, and another academy.
    const wrongYear = await makeCourse(academy._id, owner._id, { title: "AL 2028 course", examYear: 2028 });
    await makeCourse(academy._id, owner._id, { title: "OL 2027 course", exam: "OL", examYear: 2027 });
    const draft = await makeCourse(academy._id, owner._id, { title: "Draft course", status: "draft" });
    await makeCourse(academy._id, owner._id, { title: "Archived course", status: "archived" });

    const other = await makeAcademy({ slug: "cohort-other" });
    await makeCourse(other.academy._id, other.owner._id, { title: "Other academy course" });

    const api = client(ctx.app);
    await api.login(student.email);

    const list = await api.get("/api/student/courses");
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(matching.length);
    expect(list.body.every((course) => course.exam === "AL" && course.examYear === 2027)).toBe(true);
    expect((await api.get(`/api/student/courses/${wrongYear.id}`)).status).toBe(404);
    expect((await api.get(`/api/student/courses/${draft.id}`)).status).toBe(404);

    const overview = await api.get("/api/student/overview");
    expect(overview.status).toBe(200);
    expect(overview.body.stats.availableCourses).toBe(list.body.length);

    // Search must not widen the cohort.
    const searched = await api.get("/api/student/courses?q=Other");
    expect(searched.status).toBe(200);
    expect(searched.body).toHaveLength(0);
  });

  it("an O/L student sees only O/L courses of their year", async () => {
    const { academy, owner } = await makeAcademy({ slug: "ol-cohort" });
    const student = await makeStudent(academy._id, {
      profile: { exam: "OL", examYear: 2026, grade: 11, identityNumber: "200912345678" },
    });

    await makeCourse(academy._id, owner._id, { title: "OL 2026 science", exam: "OL", examYear: 2026 });
    await makeCourse(academy._id, owner._id, { title: "AL 2027 maths" });

    const api = client(ctx.app);
    await api.login(student.email);

    const list = await api.get("/api/student/courses");
    expect(list.body).toHaveLength(1);
    expect(list.body[0].exam).toBe("OL");

    const overview = await api.get("/api/student/overview");
    expect(overview.body.stats.availableCourses).toBe(1);
  });

  it("a non-enrolled student gets metadata and counts, never lesson titles", async () => {
    const { academy, owner } = await makeAcademy({ slug: "metadata-only" });
    const student = await makeStudent(academy._id);
    const course = await makeCourse(academy._id, owner._id);
    await makeLesson(academy._id, course._id, { title: "Secret lesson title" });

    const api = client(ctx.app);
    await api.login(student.email);

    const detail = await api.get(`/api/student/courses/${course._id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.enrolled).toBe(false);
    expect(detail.body.lessonCount).toBe(1);
    expect(Array.isArray(detail.body.lessonSummary)).toBe(true);
    expect(JSON.stringify(detail.body)).not.toContain("Secret lesson title");
  });
});
