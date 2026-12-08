/**
 * npm run seed
 *
 * DEMO DATA ONLY. Every account, name, phone and identity number below is
 * invented for local development. Nothing here is real personal data.
 *
 * The seed is idempotent: every record is matched on a natural key (email,
 * slug, title) and updated in place, so running it twice never duplicates.
 *
 * Demo passwords are printed here and nowhere else. Refuses to run in production.
 */
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { config } from "./src/config/index.js";
import { connectDb, disconnectDb } from "./src/db.js";
import {
  Academy,
  User,
  Subscription,
  Course,
  ClassBatch,
  Lesson,
  Enrollment,
  PaymentSubmission,
  Asset,
  AuditEvent,
  Plan,
  getSettings,
} from "./src/models/index.js";
import { hashPassword } from "./src/services/password.js";
import { createStorage, buildAssetPath, BUCKETS } from "./src/services/storage.js";
import { addOneYear, startOfTodayUtc } from "./src/utils/dates.js";
import { demoPdf, demoPng } from "./src/utils/demoFiles.js";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

const DEV_OVERRIDE = process.env.ZAVLEA_ALLOW_SEED === "1";

if (config.isProduction && !DEV_OVERRIDE) {
  console.error("[seed] refused: the demo seed never runs in production.");
  process.exit(1);
}

if (config.isProduction) {
  console.warn("[seed] development override active (ZAVLEA_ALLOW_SEED=1). Running demo data in production.");
} else {
  console.log("[seed] development mode: running demo seed.");
}

/* ------------------------------------------------------------------ accounts */

const DEMO = {
  superadmin: { email: "admin@zavlea.test", password: "Admin#2026", name: "Platform Admin" },
  sunrise: {
    name: "Sunrise Academy",
    slug: "sunrise-academy",
    owner: { email: "nimal@sunrise.test", password: "Teacher#2026", name: "Nimal Perera" },
    assistant: { email: "assistant@sunrise.test", password: "Assistant#2026", name: "Sanduni Silva" },
  },
  lakeview: {
    name: "Lakeview Institute",
    slug: "lakeview-institute",
    owner: { email: "pending@lakeview.test", password: "Teacher#2026", name: "Ruwan Fernando" },
  },
  studentPassword: "Student#2026",
};

const STUDENTS = [
  {
    email: "kavindu@sunrise.test",
    name: "Kavindu Jayasinghe",
    exam: "AL",
    examYear: 2027,
    grade: 12,
    approvalStatus: "approved",
    access: "future",
    identityNumber: "200712345678",
    school: "Ananda College (demo)",
    phone: "0770000001",
  },
  {
    email: "tharushi@sunrise.test",
    name: "Tharushi Bandara",
    exam: "OL",
    examYear: 2026,
    grade: 11,
    approvalStatus: "approved",
    access: "future",
    identityNumber: "200912345679",
    school: "Visakha Vidyalaya (demo)",
    phone: "0770000002",
  },
  {
    email: "isuru@sunrise.test",
    name: "Isuru Wickramasinghe",
    exam: "AL",
    examYear: 2027,
    grade: 12,
    approvalStatus: "pending",
    access: "none",
    identityNumber: "200712345680",
    school: "Nalanda College (demo)",
    phone: "0770000003",
  },
  {
    email: "dinuka@sunrise.test",
    name: "Dinuka Herath",
    exam: "AL",
    examYear: 2027,
    grade: 12,
    approvalStatus: "approved",
    access: "expired",
    identityNumber: "200712345681",
    school: "Royal College (demo)",
    phone: "0770000004",
  },
  {
    email: "sanduni@sunrise.test",
    name: "Sanduni Rathnayake",
    exam: "AL",
    examYear: 2027,
    grade: 13,
    approvalStatus: "approved",
    access: "future",
    identityNumber: "200612345682",
    school: "Devi Balika (demo)",
    phone: "0770000005",
  },
  {
    email: "malith@sunrise.test",
    name: "Malith Gunawardena",
    exam: "OL",
    examYear: 2026,
    grade: 10,
    approvalStatus: "rejected",
    access: "none",
    identityNumber: "201012345683",
    school: "Isipathana (demo)",
    phone: "0770000006",
  },
];

/* ------------------------------------------------------------------ helpers */

async function upsertUser(filter, data, password) {
  const existing = await User.findOne({ ...filter, studentAccountId: null });
  const passwordHash = await hashPassword(password);

  if (existing) {
    Object.assign(existing, data);
    existing.passwordHash = passwordHash;
    await existing.save();
    return existing;
  }
  return User.create({ ...data, ...filter, passwordHash });
}

function accessDate(kind) {
  if (kind === "future") return addOneYear(startOfTodayUtc());
  if (kind === "expired") return new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  return null;
}

async function upsertCourse(academyId, ownerId, data) {
  const existing = await Course.findOne({ academyId, title: data.title });
  if (existing) {
    Object.assign(existing, data);
    await existing.save();
    return existing;
  }
  return Course.create({ ...data, academyId, createdBy: ownerId });
}

async function upsertLesson(academyId, courseId, data) {
  const existing = await Lesson.findOne({ academyId, courseId, title: data.title });
  if (existing) {
    Object.assign(existing, data);
    await existing.save();
    return existing;
  }
  return Lesson.create({ ...data, academyId, courseId });
}

async function upsertEnrollment(academyId, studentId, courseId, data) {
  const existing = await Enrollment.findOne({ studentId, courseId });
  if (existing) {
    Object.assign(existing, data);
    await existing.save();
    return existing;
  }
  return Enrollment.create({ academyId, studentId, courseId, ...data });
}

async function demoReceipt(storage, academyId, ownerId, kind) {
  const buffer = kind === "png" ? demoPng() : demoPdf("ZAVLEA demo bank slip - not a real payment");
  const ext = kind === "png" ? "png" : "pdf";
  const mime = kind === "png" ? "image/png" : "application/pdf";
  const objectPath = buildAssetPath("receipt", academyId, ext);

  await storage.upload(BUCKETS.receipts, objectPath, buffer, mime);

  return Asset.create({
    academyId,
    ownerId,
    bucket: BUCKETS.receipts,
    path: objectPath,
    originalName: `demo-slip.${ext}`,
    mime,
    size: buffer.length,
    kind: "receipt",
  });
}

/* ------------------------------------------------------------------ seed */

async function seed() {
  const storage = createStorage({ config, rootDir });
  const { connectDb, disconnectDb } = await import("./src/db.js");
  await connectDb(config.mongoUri);
  console.log("[seed] DEMO DATA - invented accounts for local development only.");
  console.log(`[seed] connected to ${config.mongoUri}`);

  const settings = await getSettings();
  settings.platformName = "ZAVLEA";
  settings.supportEmail = "support@zavlea.test";
  await settings.save();

  /* plans */
  const planData = [
    { name: "Academy Annual", annualPrice: 24000, features: ["Unlimited students", "Unlimited courses", "Payment tracking"] },
    { name: "Academy Starter", annualPrice: 12000, features: ["Up to 100 students", "5 courses"], maxStudents: 100, maxCourses: 5 },
  ];
  for (const plan of planData) {
    await Plan.findOneAndUpdate({ name: plan.name }, { $set: { ...plan, active: true, currency: "LKR" } }, { upsert: true });
  }

  /* superadmin */
  const adminPassword = config.seedAdminPassword || DEMO.superadmin.password;
  const superadmin = await upsertUser(
    { email: DEMO.superadmin.email },
    { name: DEMO.superadmin.name, role: "superadmin", status: "active", academyId: null },
    adminPassword
  );

  /* academy 1 - approved, live subscription */
  let sunrise = await Academy.findOne({ slug: DEMO.sunrise.slug });
  if (!sunrise) {
    sunrise = await Academy.create({
      name: DEMO.sunrise.name,
      slug: DEMO.sunrise.slug,
      applicationStatus: "approved",
      subjects: ["Combined Maths", "Physics", "Chemistry", "Science"],
      branding: {
        teacherDisplayName: "Nimal Perera",
        tagline: "A/L and O/L tuition in Colombo (demo)",
        description: "Demo academy for local development. Not a real institution.",
        primaryColor: "#6D4AFF",
        contactEmail: "hello@sunrise.test",
        contactPhone: "0110000000",
        bankInstructions: "DEMO ONLY - Bank of Demo, Branch 001, Account 0000000000. Not a real account.",
      },
    });
  } else {
    sunrise.applicationStatus = "approved";
    await sunrise.save();
  }

  const owner = await upsertUser(
    { email: DEMO.sunrise.owner.email },
    {
      name: DEMO.sunrise.owner.name,
      role: "owner",
      status: "active",
      academyId: sunrise._id,
      phone: "0770000100",
    },
    DEMO.sunrise.owner.password
  );
  sunrise.ownerId = owner._id;
  await sunrise.save();

  const assistant = await upsertUser(
    { email: DEMO.sunrise.assistant.email },
    {
      name: DEMO.sunrise.assistant.name,
      role: "assistant",
      status: "active",
      academyId: sunrise._id,
      phone: "0770000101",
    },
    DEMO.sunrise.assistant.password
  );

  /* academy 2 - pending application */
  let lakeview = await Academy.findOne({ slug: DEMO.lakeview.slug });
  if (!lakeview) {
    lakeview = await Academy.create({
      name: DEMO.lakeview.name,
      slug: DEMO.lakeview.slug,
      applicationStatus: "pending",
      subjects: ["ICT"],
      branding: { description: "Demo pending application.", contactEmail: "hello@lakeview.test" },
    });
  } else {
    lakeview.applicationStatus = "pending";
    await lakeview.save();
  }

  const pendingOwner = await upsertUser(
    { email: DEMO.lakeview.owner.email },
    {
      name: DEMO.lakeview.owner.name,
      role: "owner",
      status: "pending",
      academyId: lakeview._id,
      phone: "0770000200",
    },
    DEMO.lakeview.owner.password
  );
  lakeview.ownerId = pendingOwner._id;
  await lakeview.save();

  /* subscription with a renewal history */
  const startsAt = startOfTodayUtc();
  const expiresAt = addOneYear(startsAt);
  let subscription = await Subscription.findOne({ academyId: sunrise._id });
  if (!subscription) {
    subscription = await Subscription.create({
      academyId: sunrise._id,
      planName: "Academy Annual",
      annualPrice: 24000,
      currency: "LKR",
      startsAt,
      expiresAt,
      renewals: [
        {
          startsAt,
          expiresAt,
          reference: "DEMO-RENEW-0001",
          amount: 24000,
          recordedBy: superadmin._id,
          recordedAt: new Date(),
          idempotencyKey: "demo-renewal-0001",
        },
      ],
    });
  } else {
    subscription.expiresAt = expiresAt;
    await subscription.save();
  }

  /* students */
  const students = [];
  for (const student of STUDENTS) {
    const doc = await upsertUser(
      { email: student.email },
      {
        name: student.name,
        role: "student",
        status: "active",
        academyId: sunrise._id,
        phone: student.phone,
        studentProfile: {
          exam: student.exam,
          examYear: student.examYear,
          grade: student.grade,
          school: student.school,
          phone: student.phone,
          ageAtRegistration: student.grade === 10 ? 15 : student.grade === 11 ? 16 : student.grade === 12 ? 17 : 18,
          identityNumber: student.identityNumber,
          approvalStatus: student.approvalStatus,
          rejectionReason: student.approvalStatus === "rejected" ? "Demo rejection: incomplete details." : "",
          allowedGrades: [],
          accessExpiresAt: accessDate(student.access),
        },
      },
      DEMO.studentPassword
    );
    students.push({ ...student, doc });
  }

  const byEmail = new Map(students.map((s) => [s.email, s.doc]));

  /* courses */
  const courses = [];
  const courseData = [
    { title: "A/L Combined Maths 2027", subject: "Combined Maths", exam: "AL", examYear: 2027, fee: 3500, status: "published", coverTone: "violet", description: "Demo A/L combined maths course." },
    { title: "A/L Physics 2027", subject: "Physics", exam: "AL", examYear: 2027, fee: 0, status: "published", coverTone: "cyan", description: "Demo free A/L physics course." },
    { title: "O/L Science 2026", subject: "Science", exam: "OL", examYear: 2026, fee: 2500, status: "published", coverTone: "amber", description: "Demo O/L science course." },
    { title: "A/L Chemistry 2027", subject: "Chemistry", exam: "AL", examYear: 2027, fee: 3000, status: "draft", coverTone: "rose", description: "Demo draft course, not yet published." },
  ];
  for (const data of courseData) {
    courses.push(await upsertCourse(sunrise._id, owner._id, data));
  }
  const [maths, physics, science, chemistry] = courses;

  /* classes */
  const classData = [
    { courseId: maths._id, name: "Colombo Weekday (demo)", scheduleText: "Mon and Wed 4pm - 6pm" },
    { courseId: maths._id, name: "Colombo Weekend (demo)", scheduleText: "Saturday 8am - 12pm" },
    { courseId: science._id, name: "O/L Evening (demo)", scheduleText: "Tuesday 5pm - 7pm" },
  ];
  for (const data of classData) {
    await ClassBatch.findOneAndUpdate(
      { academyId: sunrise._id, courseId: data.courseId, name: data.name },
      { $set: { ...data, academyId: sunrise._id, timezone: "Asia/Colombo", status: "active" } },
      { upsert: true }
    );
  }

  /* lessons - 8 total, one with 7 videos */
  const sevenVideos = Array.from({ length: 7 }, (_, index) => ({
    title: `Demo recording part ${index + 1}`,
    type: "youtube",
    url: `https://www.youtube.com/watch?v=demo${String(index + 1).padStart(4, "0")}`,
    description: "Demo video, not a real recording.",
    sortOrder: index,
  }));

  const lessonData = [
    { courseId: maths._id, title: "Integration basics", grade: 12, term: 1, category: "theory", status: "published", videos: sevenVideos, sortOrder: 0 },
    { courseId: maths._id, title: "Integration revision", grade: 12, term: 1, category: "revision", status: "published", videos: [{ title: "Demo revision", type: "youtube", url: "https://youtu.be/demo1001", sortOrder: 0 }], sortOrder: 1 },
    { courseId: maths._id, title: "Grade 13 integration", grade: 13, term: 1, category: "theory", status: "published", videos: [{ title: "Demo G13", type: "youtube", url: "https://youtu.be/demo1002", sortOrder: 0 }], sortOrder: 2 },
    { courseId: maths._id, title: "Live class recording", grade: 12, term: 2, category: "theory", status: "published", videos: [{ title: "Demo Zoom session", type: "zoom", url: "https://zoom.us/rec/share/demo-session", sortOrder: 0 }], sortOrder: 3 },
    { courseId: maths._id, title: "Unpublished draft lesson", grade: 12, term: 2, category: "paper", status: "draft", videos: [], sortOrder: 4 },
    { courseId: physics._id, title: "Mechanics introduction", grade: 12, term: 1, category: "theory", status: "published", videos: [{ title: "Demo mechanics", type: "youtube", url: "https://youtu.be/demo2001", sortOrder: 0 }], sortOrder: 0 },
    { courseId: science._id, title: "O/L chemistry basics", grade: 11, term: 1, category: "theory", status: "published", videos: [{ title: "Demo O/L", type: "youtube", url: "https://youtu.be/demo3001", sortOrder: 0 }], sortOrder: 0 },
    { courseId: chemistry._id, title: "Organic chemistry draft", grade: 12, term: 1, category: "theory", status: "draft", videos: [], sortOrder: 0 },
  ];

  const lessons = [];
  for (const data of lessonData) {
    lessons.push(
      await upsertLesson(sunrise._id, data.courseId, {
        title: data.title,
        description: "Demo lesson content.",
        grade: data.grade,
        term: data.term,
        category: data.category,
        sortOrder: data.sortOrder,
        status: data.status,
        publishAt: null,
        videos: data.videos,
      })
    );
  }

  /* enrollments in every state */
  const kavindu = byEmail.get("kavindu@sunrise.test");
  const tharushi = byEmail.get("tharushi@sunrise.test");
  const isuru = byEmail.get("isuru@sunrise.test");
  const dinuka = byEmail.get("dinuka@sunrise.test");
  const sanduni = byEmail.get("sanduni@sunrise.test");

  const enrollments = {
    approvedPaid: await upsertEnrollment(sunrise._id, kavindu._id, maths._id, {
      status: "approved",
      paymentStatus: "approved",
      approvedAt: new Date(),
      approvedBy: owner._id,
    }),
    approvedFree: await upsertEnrollment(sunrise._id, kavindu._id, physics._id, {
      status: "approved",
      paymentStatus: "none",
      approvedAt: new Date(),
      approvedBy: owner._id,
    }),
    pendingPayment: await upsertEnrollment(sunrise._id, tharushi._id, science._id, {
      status: "pending",
      paymentStatus: "submitted",
    }),
    pendingNoPayment: await upsertEnrollment(sunrise._id, isuru._id, maths._id, {
      status: "pending",
      paymentStatus: "none",
    }),
    rejected: await upsertEnrollment(sunrise._id, dinuka._id, maths._id, {
      status: "rejected",
      paymentStatus: "rejected",
      rejectionReason: "Demo rejection: payment reference did not match.",
    }),
    expired: await upsertEnrollment(sunrise._id, sanduni._id, maths._id, {
      status: "expired",
      paymentStatus: "approved",
    }),
  };

  /* payments with generated dummy receipts */
  const paymentData = [
    { enrollment: enrollments.approvedPaid, student: kavindu, course: maths, amount: 3500, status: "approved", kind: "pdf", reference: "DEMO-TXN-0001" },
    { enrollment: enrollments.pendingPayment, student: tharushi, course: science, amount: 2500, status: "submitted", kind: "png", reference: "DEMO-TXN-0002" },
    { enrollment: enrollments.rejected, student: dinuka, course: maths, amount: 3500, status: "rejected", kind: "pdf", reference: "DEMO-TXN-0003" },
  ];

  for (const data of paymentData) {
    const existing = await PaymentSubmission.findOne({
      enrollmentId: data.enrollment._id,
      reference: data.reference,
    });
    if (existing) continue;

    const asset = await demoReceipt(storage, sunrise._id, data.student._id, data.kind);
    await PaymentSubmission.create({
      academyId: sunrise._id,
      enrollmentId: data.enrollment._id,
      studentId: data.student._id,
      courseId: data.course._id,
      amount: data.amount,
      currency: "LKR",
      reference: data.reference,
      assetId: asset._id,
      status: data.status,
      reviewedBy: data.status === "submitted" ? null : owner._id,
      reviewedAt: data.status === "submitted" ? null : new Date(),
      reviewReason: data.status === "rejected" ? "Demo rejection: reference mismatch." : "",
    });
  }

  /* audit events */
  const auditSeeds = [
    { action: "academy.application.approved", entityType: "Academy", entityId: sunrise._id },
    { action: "subscription.renewed", entityType: "Academy", entityId: sunrise._id },
    { action: "student.approval.approved", entityType: "User", entityId: kavindu._id },
    { action: "enrollment.approved", entityType: "Enrollment", entityId: enrollments.approvedPaid._id },
    { action: "payment.approved", entityType: "PaymentSubmission", entityId: null },
  ];
  for (const event of auditSeeds) {
    const exists = await AuditEvent.findOne({
      academyId: sunrise._id,
      action: event.action,
      entityId: event.entityId,
    });
    if (!exists) {
      await AuditEvent.create({
        academyId: sunrise._id,
        actorId: owner._id,
        actorRole: "owner",
        action: event.action,
        entityType: event.entityType,
        entityId: event.entityId,
        meta: { demo: true },
        ip: "127.0.0.1",
      });
    }
  }

  /* summary */
  const counts = {
    users: await User.countDocuments(),
    academies: await Academy.countDocuments(),
    courses: await Course.countDocuments(),
    lessons: await Lesson.countDocuments(),
    enrollments: await Enrollment.countDocuments(),
    payments: await PaymentSubmission.countDocuments(),
    plans: await Plan.countDocuments(),
    audits: await AuditEvent.countDocuments(),
  };

  console.log("");
  console.log("[seed] done:", JSON.stringify(counts));
  console.log("");
  console.log("  ================================================================");
  console.log("  DEMO ACCOUNTS - local development only, invented data");
  console.log("  ================================================================");
  console.log(`  superadmin : ${DEMO.superadmin.email} / ${adminPassword}`);
  console.log(`  owner      : ${DEMO.sunrise.owner.email} / ${DEMO.sunrise.owner.password}   (Sunrise Academy, active)`);
  console.log(`  assistant  : ${DEMO.sunrise.assistant.email} / ${DEMO.sunrise.assistant.password}`);
  console.log(`  owner      : ${DEMO.lakeview.owner.email} / ${DEMO.lakeview.owner.password}   (Lakeview Institute, pending)`);
  console.log("");
  console.log(`  students (all ${DEMO.studentPassword}):`);
  for (const student of STUDENTS) {
    console.log(
      `    ${student.email.padEnd(26)} ${student.exam} ${student.examYear} G${student.grade}  ${student.approvalStatus}${student.access === "expired" ? " (access expired)" : ""}`
    );
  }
  console.log("  ================================================================");
  console.log("");

  await disconnectDb();
}

seed().catch(async (error) => {
  console.error(`[seed] failed: ${error.message}`);
  await disconnectDb().catch(() => {});
  process.exit(1);
});
