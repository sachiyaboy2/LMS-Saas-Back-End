import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestServer, client } from "./helpers.js";

let ctx;
let api;

beforeAll(async () => {
  ctx = await startTestServer();
  api = client(ctx.app);
});

afterAll(async () => {
  await ctx.stop();
});

describe("harness", () => {
  it("answers health and ready", async () => {
    const health = await api.get("/api/health");
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ ok: true });

    const ready = await api.get("/api/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.ok).toBe(true);
    expect(ready.body.db).toBe("connected");
  });

  it("uses the contract error shape for unknown routes", async () => {
    const res = await api.get("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(typeof res.body.error.message).toBe("string");
  });
});
