import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Academy, Plan, Subscription } from "../src/models/index.js";
import { demoPdf, demoPng } from "../src/utils/demoFiles.js";
import { addOneYear } from "../src/utils/dates.js";
import { client, makeAcademy, makeSuperadmin, startTestServer } from "./helpers.js";

let ctx;
let admin;
let plan;
beforeAll(async () => {
  ctx = await startTestServer();
  const superadmin = await makeSuperadmin();
  admin = client(ctx.app);
  await admin.login(superadmin.email);
  plan = await Plan.create({ name: "Academy Plus", annualPrice: 24000, currency: "LKR" });
});
afterAll(async () => { await ctx?.stop(); });

const teacher = (slug, price = 24000) => ({
  name: "QA Academy Owner", email: `${slug}@test.local`, password: "Password123",
  passwordConfirm: "Password123", phone: "0771234567",
  academyName: slug, slug, subjects: ["Maths"],
  plan: { planId: plan.id, annualPrice: price, currency: "LKR" },
});
const register = (data) => client(ctx.app).post("/api/auth/register/teacher", data);
const setupField = "/api/admin/settings";
const application = "/api/teacher/application";

describe("academy plan purchase", () => {
  it("requires verified proof, allows correction, and activates the quoted plan exactly once", async () => {
    const payload = teacher("paid-test-academy");
    const noBank = await register(payload);
    expect(noBank.body.error.code).toBe("PAYMENT_SETUP_REQUIRED");
    expect(await Academy.exists({ slug: payload.slug })).toBeNull();
    const settings = await admin.patch(setupField, {
      subscriptionPaymentInstructions: "QA Bank\nUse test account 1234.",
    });
    expect(settings.status).toBe(200);
    const stale = await register(teacher(payload.slug, 20000));
    expect(stale.body.error.code).toBe("PLAN_CHANGED");
    expect((await register({ ...payload, plan: undefined })).status).toBe(400);
    expect((await register(payload)).status).toBe(201);

    const owner = client(ctx.app);
    expect((await owner.login(payload.email)).status).toBe(200);
    const a = await Academy.findOne({ slug: payload.slug });
    const decisionPath = `/api/admin/applications/${a.id}/decision`;
    const renewPath = `/api/admin/academies/${a.id}/subscription/renew`;
    expect((await owner.get(application)).body.checkout.paymentInstructions).toContain("QA Bank");
    expect((await owner.get("/api/teacher/courses")).status).toBe(403);
    expect((await admin.post(renewPath, { reference: "manual-bypass-test" })).body.error.code)
      .toBe("APPLICATION_AWAITING_REVIEW");
    const prematurelyApproved = await admin.post(decisionPath, {
      decision: "approved", reviewId: a.onboarding.reviewId, paymentVerified: true,
    });
    expect(prematurelyApproved.body.error.code).toBe("APPLICATION_NOT_READY");

    await Plan.updateOne({ _id: plan.id }, { $set: { annualPrice: 26000, active: false } });
    const reference = { reference: "QA-BANK-001" };
    const post = (file, filename, fields = reference) =>
      owner.postFile(application + "/submit", "receipt", file, filename, fields);
    expect((await owner.post(application + "/submit", reference)).body.error.code).toBe("FILE_REQUIRED");
    expect((await post(Buffer.from("not an image"), "receipt.png")).body.error.code).toBe("FILE_TYPE_INVALID");
    expect((await post(demoPng(), "receipt.png", {})).status).toBe(400);
    const proof = await post(demoPng(), "receipt.png");
    expect(proof.status).toBe(201);
    expect(proof.body.checkout.annualPrice).toBe(24000);
    expect((await Academy.findById(a.id)).onboarding.receipt.bucket).toBe("subscription-slips");
    expect((await post(demoPng(), "receipt.png")).status).toBe(409);
    expect(await Subscription.exists({ academyId: a._id })).toBeNull();

    const listItem = async () => (await admin.get("/api/admin/applications")).body.find((item) => item.id === a.id);
    const firstReview = (await listItem()).checkout.reviewId;
    const receiptPath = `/api/admin/applications/${a.id}/receipt?reviewId=${firstReview}`;
    expect((await owner.get(receiptPath)).status).toBe(403);
    const signed = await admin.get(receiptPath);
    expect(signed.status).toBe(200);
    expect(signed.headers["cache-control"]).toBe("no-store");
    const url = new URL(signed.body.url);
    const asset = await client(ctx.app).get(url.pathname + url.search);
    expect(asset.status).toBe(200);
    expect(asset.headers["content-type"]).toMatch(/^image\/png/);
    expect((await admin.post(decisionPath, { reviewId: firstReview, decision: "approved" })).body.error.code)
      .toBe("PAYMENT_NOT_VERIFIED");
    const correction = await admin.post(decisionPath, {
      reviewId: firstReview, decision: "rejected", reason: "The amount is unreadable.",
    });
    expect(correction.body.checkout.status).toBe("needs_correction");
    expect((await owner.get(application)).body.checkout.reviewNote).toBe("The amount is unreadable.");
    expect((await post(demoPdf("Corrected payment proof"), "receipt.pdf")).status).toBe(201);
    const newReview = (await listItem()).checkout.reviewId;
    expect((await admin.get(receiptPath)).status).toBe(409);
    expect((await admin.post(decisionPath, {
      reviewId: firstReview, decision: "approved", paymentVerified: true,
    })).body.error.code).toBe("REVIEW_CHANGED");

    const approve = { reviewId: newReview, decision: "approved", paymentVerified: true };
    const approvals = await Promise.all([admin.post(decisionPath, approve), admin.post(decisionPath, approve)]);
    expect(approvals.map((reply) => reply.status)).toEqual([200, 200]);
    const saved = await Subscription.findOne({ academyId: a._id });
    expect(saved.annualPrice).toBe(24000);
    expect(saved.expiresAt).toEqual(addOneYear(saved.startsAt));
    expect(saved.renewals).toHaveLength(1);
    expect((await owner.get("/api/teacher/courses")).status).toBe(200);
  }, 60000);

  it("lets an older pending academy select a current plan and keeps the same proof out of two applications", async () => {
    await Plan.updateOne({ _id: plan.id }, { $set: { annualPrice: 24000, active: true } });
    const legacy = await makeAcademy({ slug: "legacy-pending-academy", applicationStatus: "pending", withSubscription: false });
    const owner = client(ctx.app);
    await owner.login(legacy.owner.email);
    expect((await owner.get(application)).body.checkout).toBeNull();
    const selected = teacher("double-proof-academy");
    expect((await owner.post(application + "/plan", selected.plan)).status).toBe(200);
    expect((await owner.post(application + "/plan", selected.plan)).status).toBe(409);
    expect((await register(selected)).status).toBe(201);
    const other = client(ctx.app);
    await other.login(selected.email);
    const file = demoPdf("Duplicate test receipt");
    const responses = await Promise.all([owner, other].map((actor) =>
      actor.postFile(application + "/submit", "receipt", file, "receipt.pdf", { reference: "QA-BANK-002" }),
    ));
    expect(responses.map((reply) => reply.status).sort()).toEqual([201, 409]);
    expect(responses.find((reply) => reply.status === 409).body.error.code).toBe("RECEIPT_ALREADY_USED");
  });
});
