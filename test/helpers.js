import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";

import { readConfig } from "../src/config/index.js";
import { connectDb, disconnectDb } from "../src/db.js";
import { createApp } from "../src/app.js";
import { createStorage } from "../src/services/storage.js";
import { hashPassword } from "../src/services/password.js";
import { addOneYear, startOfTodayUtc } from "../src/utils/dates.js";
import {
  Academy,
  User,
  Subscription,
  Course,
  Lesson,
  ClassBatch,
  Enrollment,
  Plan,
} from "../src/models/index.js";

/**
 * A real Express app against a real disposable MongoDB.
 * Authorization is never mocked.
 */
export async function startTestServer() {
  const mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri();
  await connectDb(uri);

  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "zavlea-test-"));

  const config = readConfig({
    NODE_ENV: "test",
    PORT: "4100",
    MONGODB_URI: uri,
    SESSION_SECRET: "test-session-secret-that-is-long-enough-1234567890",
    APP_ORIGIN: "http://localhost:5173",
    APP_PUBLIC_URL: "http://localhost:5173",
    API_PUBLIC_URL: "http://localhost:4100",
    // The suite makes many requests; the production defaults stay in .env.example.
    RATE_LIMIT_GENERAL: "100000",
    RATE_LIMIT_AUTH: "100000",
  });

  const storage = createStorage({ config, rootDir });
  const app = createApp({ config, storage });
  // Wait for connect-mongo's TTL index before short tests can disconnect.
  await new Promise((resolve, reject) => {
    app.locals.sessionStore.get("startup-check", (error) => error ? reject(error) : resolve());
  });

  return {
    app,
    config,
    storage,
    mongod,
    rootDir,
    async stop() {
      // The app and the session store share one MongoClient. Close mongoose
      // first, then tell connect-mongo to stand down so its teardown is a
      // no-op, then stop mongod.
      const store = app.locals.sessionStore;
      try {
        store.options.autoRemove = "none";
        store.options.touchAfter = 0;
        for (const key of Object.keys(store._expires || {})) clearTimeout(store._expires[key]);
        store.clientP = Promise.resolve(null);
      } catch {
        /* store internals differ between versions - teardown must not fail */
      }

      await disconnectDb("test teardown");
      await mongod.stop().catch(() => {});
      await fs.rm(rootDir, { recursive: true, force: true });
    },
  };
}

/** Cookie-keeping client that always sends the CSRF header on mutations. */
export function client(app) {
  const agent = request.agent(app);
  const csrf = (req) => req.set("X-Zavlea", "1");

  return {
    agent,
    get: (url) => agent.get(url),
    post: (url, body) => csrf(agent.post(url)).send(body ?? {}),
    patch: (url, body) => csrf(agent.patch(url)).send(body ?? {}),
    put: (url, body) => csrf(agent.put(url)).send(body ?? {}),
    del: (url, body) => csrf(agent.delete(url)).send(body ?? {}),
    postFile: (url, field, buffer, filename, fields = {}) => {
      const req = csrf(agent.post(url)).attach(field, buffer, filename);
      for (const [key, value] of Object.entries(fields)) req.field(key, String(value));
      return req;
    },
    async login(email, password = "Password123") {
      return csrf(agent.post("/api/auth/login")).send({ email, password });
    },
  };
}

/* ------------------------------------------------------------------ factories */

let counter = 0;
const unique = (prefix) => `${prefix}-${(counter += 1)}`;

export async function makeAcademy({
  slug,
  name = "Test Academy",
  applicationStatus = "approved",
  suspended = false,
  withSubscription = true,
  subscriptionExpiresAt,
} = {}) {
  const academy = await Academy.create({
    name,
    slug: slug || unique("academy"),
    applicationStatus,
    suspended,
    subjects: ["Maths"],
    branding: { bankInstructions: "Demo bank instructions", primaryColor: "#6D4AFF" },
  });

  const owner = await User.create({
    name: "Owner Teacher",
    email: `${unique("owner")}@test.local`,
    passwordHash: await hashPassword("Password123"),
    role: "owner",
    status: applicationStatus === "approved" ? "active" : "pending",
    academyId: academy._id,
  });

  academy.ownerId = owner._id;
  await academy.save();

  let subscription = null;
  if (withSubscription) {
    subscription = await Subscription.create({
      academyId: academy._id,
      planName: "Academy Annual",
      annualPrice: 24000,
      startsAt: startOfTodayUtc(),
      expiresAt: subscriptionExpiresAt || addOneYear(startOfTodayUtc()),
      renewals: [],
    });
  }

  return { academy, owner, subscription };
}

export async function makeStudent(academyId, overrides = {}) {
  const profile = {
    exam: "AL",
    examYear: 2027,
    grade: 12,
    school: "Test School",
    phone: "0770000000",
    ageAtRegistration: 17,
    identityNumber: "200712345678",
    approvalStatus: "approved",
    allowedGrades: [],
    accessExpiresAt: addOneYear(startOfTodayUtc()),
    ...overrides.profile,
  };

  const user = await User.create({
    name: overrides.name || "Test Student",
    email: overrides.email || `${unique("student")}@test.local`,
    passwordHash: await hashPassword("Password123"),
    role: "student",
    status: "active",
    academyId,
    phone: profile.phone,
    studentProfile: profile,
  });

  return user;
}

export async function makeAssistant(academyId) {
  return User.create({
    name: "Test Assistant",
    email: `${unique("assistant")}@test.local`,
    passwordHash: await hashPassword("Password123"),
    role: "assistant",
    status: "active",
    academyId,
  });
}

export async function makeSuperadmin() {
  return User.create({
    name: "Platform Admin",
    email: `${unique("admin")}@test.local`,
    passwordHash: await hashPassword("Password123"),
    role: "superadmin",
    status: "active",
    academyId: null,
  });
}

export async function makeCourse(academyId, ownerId, overrides = {}) {
  return Course.create({
    academyId,
    createdBy: ownerId,
    title: overrides.title || unique("Course"),
    subject: "Maths",
    exam: "AL",
    examYear: 2027,
    description: "Test course",
    fee: 0,
    coverTone: "violet",
    status: "published",
    ...overrides,
  });
}

export async function makeLesson(academyId, courseId, overrides = {}) {
  return Lesson.create({
    academyId,
    courseId,
    title: overrides.title || unique("Lesson"),
    description: "Test lesson",
    grade: 12,
    term: 1,
    category: "theory",
    status: "published",
    sortOrder: 0,
    videos: [
      {
        title: "Test video",
        type: "youtube",
        url: "https://www.youtube.com/watch?v=test1234",
        sortOrder: 0,
      },
    ],
    ...overrides,
  });
}

export async function makeEnrollment(academyId, studentId, courseId, overrides = {}) {
  return Enrollment.create({
    academyId,
    studentId,
    courseId,
    status: "approved",
    paymentStatus: "none",
    ...overrides,
  });
}

export { ClassBatch, Plan };
