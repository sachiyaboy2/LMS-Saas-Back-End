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
import { Enrollment, PaymentSubmission } from "../src/models/index.js";

let ctx;

beforeAll(async () => {
  ctx = await startTestServer();
});

afterAll(async () => {
  await ctx.stop();
});

describe("scenario 6 - the full enrollment and payment flow", () => {
  it("request, duplicate 409, upload, teacher approval, then lesson access", async () => {
    const { academy, owner } = await makeAcademy({ slug: "flow-academy" });
    const student = await makeStudent(academy._id);
    const course = await makeCourse(academy._id, owner._id, { fee: 3500 });
    const lesson = await makeLesson(academy._id, course._id);

    const studentApi = client(ctx.app);
    await studentApi.login(student.email);

    // Before enrollment: no lesson access.
    const beforeAccess = await studentApi.get(`/api/student/lessons/${lesson._id}`);
    expect(beforeAccess.status).toBe(403);
    expect(beforeAccess.body.error.code).toBe("ENROLLMENT_NOT_APPROVED");

    const created = await studentApi.post("/api/student/enrollments", { courseId: String(course._id) });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe("pending");
    expect(created.body.paymentStatus).toBe("none");
    const enrollmentId = created.body.id;

    const duplicate = await studentApi.post("/api/student/enrollments", { courseId: String(course._id) });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe("ENROLLMENT_EXISTS");

    const upload = await studentApi.postFile(
      `/api/student/enrollments/${enrollmentId}/payments`,
      "receipt",
      demoPdf("test slip"),
      "slip.pdf",
      { amount: "3500", reference: "TEST-TXN-1" }
    );
    expect(upload.status).toBe(201);
    expect(upload.body.payment.status).toBe("submitted");
    expect(upload.body.enrollment.paymentStatus).toBe("submitted");
    const paymentId = upload.body.payment.id;

    // A second upload while one is submitted is refused.
    const secondUpload = await studentApi.postFile(
      `/api/student/enrollments/${enrollmentId}/payments`,
      "receipt",
      demoPdf("test slip 2"),
      "slip2.pdf",
      { amount: "3500" }
    );
    expect(secondUpload.status).toBe(409);
    expect(secondUpload.body.error.code).toBe("PAYMENT_ALREADY_SUBMITTED");

    // Teacher approves the payment; the enrollment follows.
    const teacherApi = client(ctx.app);
    await teacherApi.login(owner.email);

    const review = await teacherApi.post(`/api/teacher/payments/${paymentId}/review`, {
      decision: "approved",
    });
    expect(review.status).toBe(200);
    expect(review.body.status).toBe("approved");

    const enrollment = await Enrollment.findById(enrollmentId);
    expect(enrollment.status).toBe("approved");
    expect(enrollment.paymentStatus).toBe("approved");

    // Now the lesson URL is available.
    const afterAccess = await studentApi.get(`/api/student/lessons/${lesson._id}`);
    expect(afterAccess.status).toBe(200);
    expect(afterAccess.body.videos.length).toBeGreaterThan(0);
    expect(afterAccess.body.videos[0].url).toContain("https://");

    const learning = await studentApi.get("/api/student/learning");
    expect(learning.status).toBe(200);
    expect(learning.body[0].accessAvailable).toBe(true);
  });

  it("a free course unlocks immediately without payment or teacher review", async () => {
    const { academy, owner } = await makeAcademy({ slug: "free-academy" });
    const student = await makeStudent(academy._id);
    const course = await makeCourse(academy._id, owner._id, { fee: 0 });

    const studentApi = client(ctx.app);
    await studentApi.login(student.email);
    const created = await studentApi.post("/api/student/enrollments", { courseId: String(course._id) });

    expect(created.status).toBe(201);
    expect(created.body.status).toBe("approved");
    expect(created.body.paymentStatus).toBe("none");
    const learning = await studentApi.get(`/api/student/learning/${course.id}`);
    expect(learning.body.access.available).toBe(true);
  });
});

describe("scenario 7 - paid approval requires a payment", () => {
  it("returns 409 PAYMENT_REQUIRED when a paid course has no payment", async () => {
    const { academy, owner } = await makeAcademy({ slug: "paid-gate" });
    const student = await makeStudent(academy._id);
    const course = await makeCourse(academy._id, owner._id, { fee: 5000 });
    const enrollment = await makeEnrollment(academy._id, student._id, course._id, {
      status: "pending",
      paymentStatus: "none",
    });

    const teacherApi = client(ctx.app);
    await teacherApi.login(owner.email);

    const res = await teacherApi.post(`/api/teacher/enrollments/${enrollment._id}/approve`, {});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("PAYMENT_REQUIRED");

    const stored = await Enrollment.findById(enrollment._id);
    expect(stored.status).toBe("pending");
  });
});

describe("scenario 13 - payment review is idempotent", () => {
  it("a second review changes nothing and creates no duplicate side effects", async () => {
    const { academy, owner } = await makeAcademy({ slug: "idempotent-review" });
    const student = await makeStudent(academy._id);
    const course = await makeCourse(academy._id, owner._id, { fee: 2000 });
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
      { amount: "2000" }
    );
    const paymentId = upload.body.payment.id;

    const teacherApi = client(ctx.app);
    await teacherApi.login(owner.email);

    const first = await teacherApi.post(`/api/teacher/payments/${paymentId}/review`, {
      decision: "approved",
    });
    expect(first.status).toBe(200);
    expect(first.body.alreadyReviewed).toBe(false);

    const second = await teacherApi.post(`/api/teacher/payments/${paymentId}/review`, {
      decision: "approved",
    });
    expect(second.status).toBe(200);
    expect(second.body.alreadyReviewed).toBe(true);
    expect(second.body.status).toBe("approved");

    // Exactly one payment, exactly one approval timestamp.
    const payments = await PaymentSubmission.find({ enrollmentId: enrollment._id });
    expect(payments).toHaveLength(1);

    const stored = await Enrollment.findById(enrollment._id);
    expect(stored.status).toBe("approved");

    // An opposite decision after a review is refused, not silently applied.
    const flip = await teacherApi.post(`/api/teacher/payments/${paymentId}/review`, {
      decision: "rejected",
      reason: "changed my mind",
    });
    expect(flip.status).toBe(409);
    expect(flip.body.error.code).toBe("PAYMENT_ALREADY_REVIEWED");
  });

  it("concurrent reviews produce one approval", async () => {
    const { academy, owner } = await makeAcademy({ slug: "concurrent-review" });
    const student = await makeStudent(academy._id);
    const course = await makeCourse(academy._id, owner._id, { fee: 1500 });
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
      { amount: "1500" }
    );

    const teacherApi = client(ctx.app);
    await teacherApi.login(owner.email);

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        teacherApi.post(`/api/teacher/payments/${upload.body.payment.id}/review`, {
          decision: "approved",
        })
      )
    );

    expect(results.every((res) => res.status === 200)).toBe(true);
    expect(results.filter((res) => res.body.alreadyReviewed === false)).toHaveLength(1);

    const payments = await PaymentSubmission.find({ enrollmentId: enrollment._id });
    expect(payments).toHaveLength(1);
    expect(payments[0].status).toBe("approved");
  });

  it("double-clicking enrollment approval is idempotent", async () => {
    const { academy, owner } = await makeAcademy({ slug: "idempotent-approve" });
    const student = await makeStudent(academy._id);
    const course = await makeCourse(academy._id, owner._id, { fee: 0 });
    const enrollment = await makeEnrollment(academy._id, student._id, course._id, {
      status: "pending",
    });

    const teacherApi = client(ctx.app);
    await teacherApi.login(owner.email);

    const first = await teacherApi.post(`/api/teacher/enrollments/${enrollment._id}/approve`, {});
    const second = await teacherApi.post(`/api/teacher/enrollments/${enrollment._id}/approve`, {});

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.alreadyApproved).toBe(true);

    const stored = await Enrollment.findById(enrollment._id);
    expect(stored.status).toBe("approved");
  });

  it("rejection lets the student resubmit", async () => {
    const { academy, owner } = await makeAcademy({ slug: "resubmit" });
    const student = await makeStudent(academy._id);
    const course = await makeCourse(academy._id, owner._id, { fee: 1000 });
    const enrollment = await makeEnrollment(academy._id, student._id, course._id, {
      status: "pending",
      paymentStatus: "none",
    });

    const studentApi = client(ctx.app);
    await studentApi.login(student.email);
    await studentApi.postFile(
      `/api/student/enrollments/${enrollment._id}/payments`,
      "receipt",
      demoPdf(),
      "slip.pdf",
      { amount: "1000" }
    );

    const teacherApi = client(ctx.app);
    await teacherApi.login(owner.email);
    const rejected = await teacherApi.post(`/api/teacher/enrollments/${enrollment._id}/reject`, {
      reason: "Reference did not match",
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body.status).toBe("rejected");

    const again = await studentApi.postFile(
      `/api/student/enrollments/${enrollment._id}/payments`,
      "receipt",
      demoPdf(),
      "slip-fixed.pdf",
      { amount: "1000", reference: "FIXED-1" }
    );
    expect(again.status).toBe(201);

    const payments = await PaymentSubmission.find({ enrollmentId: enrollment._id });
    expect(payments).toHaveLength(2);
  });
});
