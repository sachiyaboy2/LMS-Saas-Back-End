import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  startTestServer,
  client,
  makeAcademy,
  makeCourse,
  makeLesson,
} from "./helpers.js";
import { Lesson } from "../src/models/index.js";

let ctx;

beforeAll(async () => {
  ctx = await startTestServer();
});

afterAll(async () => {
  await ctx.stop();
});

const video = (n) => ({
  title: `Recording ${n}`,
  type: "youtube",
  url: `https://www.youtube.com/watch?v=video${String(n).padStart(4, "0")}`,
  description: `Part ${n}`,
  sortOrder: n - 1,
});

describe("scenario 14 - many videos per lesson", () => {
  it("persists 7 videos, then edits, removes and reorders specific ones", async () => {
    const { academy, owner } = await makeAcademy({ slug: "video-academy" });
    const course = await makeCourse(academy._id, owner._id);

    const api = client(ctx.app);
    await api.login(owner.email);

    const seven = Array.from({ length: 7 }, (_, i) => video(i + 1));
    const created = await api.post(`/api/teacher/courses/${course._id}/lessons`, {
      title: "Seven video lesson",
      description: "Holds seven recordings",
      grade: 12,
      term: 1,
      category: "theory",
      videos: seven,
    });

    expect(created.status).toBe(201);
    expect(created.body.videos).toHaveLength(7);
    expect(created.body.videoCount).toBe(7);
    const lessonId = created.body.id;

    // Persisted, not just echoed.
    const stored = await Lesson.findById(lessonId);
    expect(stored.videos).toHaveLength(7);

    const ids = created.body.videos.map((v) => v.id);

    // Edit video 3, remove video 5, reorder the rest, add an eighth.
    const next = created.body.videos
      .filter((v) => v.id !== ids[4])
      .map((v) => ({
        id: v.id,
        title: v.id === ids[2] ? "Edited recording 3" : v.title,
        type: v.type,
        url: v.url,
        description: v.description,
      }));

    next.push({
      title: "New Zoom session",
      type: "zoom",
      url: "https://zoom.us/rec/share/new-session",
    });

    // Reverse the order to prove reordering works.
    const reordered = next.slice().reverse().map((v, index) => ({ ...v, sortOrder: index }));

    const replaced = await api.put(`/api/teacher/lessons/${lessonId}/videos`, { videos: reordered });
    expect(replaced.status).toBe(200);
    expect(replaced.body.videos).toHaveLength(7); // 7 - 1 removed + 1 added

    const afterIds = replaced.body.videos.map((v) => v.id);
    expect(afterIds).not.toContain(ids[4]);
    expect(replaced.body.videos.some((v) => v.title === "Edited recording 3")).toBe(true);
    expect(replaced.body.videos.some((v) => v.type === "zoom")).toBe(true);

    // The edited video kept its identity.
    expect(afterIds).toContain(ids[2]);

    // Order is the requested order.
    expect(replaced.body.videos[0].title).toBe("New Zoom session");

    const storedAfter = await Lesson.findById(lessonId);
    expect(storedAfter.videos).toHaveLength(7);
    expect(storedAfter.videos.map((v) => String(v._id))).not.toContain(ids[4]);
  });

  it("rejects non-HTTPS and non-allow-listed hosts", async () => {
    const { academy, owner } = await makeAcademy({ slug: "video-validation" });
    const course = await makeCourse(academy._id, owner._id);
    const lesson = await makeLesson(academy._id, course._id);

    const api = client(ctx.app);
    await api.login(owner.email);

    const bad = [
      { title: "http", type: "youtube", url: "http://www.youtube.com/watch?v=x" },
      { title: "other host", type: "youtube", url: "https://vimeo.com/12345" },
      { title: "wrong type host", type: "zoom", url: "https://www.youtube.com/watch?v=x" },
      { title: "credentials", type: "youtube", url: "https://user:pass@www.youtube.com/watch?v=x" },
      { title: "javascript", type: "youtube", url: "javascript:alert(1)" },
    ];

    for (const item of bad) {
      const res = await api.put(`/api/teacher/lessons/${lesson._id}/videos`, { videos: [item] });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VIDEO_URL_INVALID");
    }

    const good = await api.put(`/api/teacher/lessons/${lesson._id}/videos`, {
      videos: [
        { title: "short link", type: "youtube", url: "https://youtu.be/abc123" },
        { title: "zoom", type: "zoom", url: "https://zoom.us/rec/share/abc" },
      ],
    });
    expect(good.status).toBe(200);
    expect(good.body.videos).toHaveLength(2);
  });

  it("enforces the 100 video cap", async () => {
    const { academy, owner } = await makeAcademy({ slug: "video-cap" });
    const course = await makeCourse(academy._id, owner._id);
    const lesson = await makeLesson(academy._id, course._id);

    const api = client(ctx.app);
    await api.login(owner.email);

    const tooMany = Array.from({ length: 101 }, (_, i) => video(i + 1));
    const res = await api.put(`/api/teacher/lessons/${lesson._id}/videos`, { videos: tooMany });
    expect(res.status).toBe(400);
  });

  it("deleting a class unassigns lessons but never deletes them", async () => {
    const { academy, owner } = await makeAcademy({ slug: "class-delete" });
    const course = await makeCourse(academy._id, owner._id);

    const api = client(ctx.app);
    await api.login(owner.email);

    const batch = await api.post(`/api/teacher/courses/${course._id}/classes`, {
      name: "Weekday",
      scheduleText: "Mon 5pm",
    });
    const lesson = await api.post(`/api/teacher/courses/${course._id}/lessons`, {
      title: "Class lesson",
      grade: 12,
      term: 1,
      category: "theory",
      classId: batch.body.id,
    });

    const deleted = await api.del(`/api/teacher/classes/${batch.body.id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.lessonsUnassigned).toBe(1);

    const stored = await Lesson.findById(lesson.body.id);
    expect(stored).toBeTruthy();
    expect(stored.classId).toBeNull();
  });
});
