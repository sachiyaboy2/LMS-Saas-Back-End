import { expect, it, vi } from "vitest";
const { upload } = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ storage: { from: () => ({ upload }) } }),
}));
import {
  BUCKETS,
  createStorage,
  supabaseStorageConfig,
} from "../src/services/storage.js";

const config = {
  supabaseUrl: "https://example.supabase.co",
  supabaseKey: "sb_secret_test_key",
};
it("uses the project base URL and rejects API route URLs or a browser key", () => {
  expect(supabaseStorageConfig(config).url).toBe(config.supabaseUrl);
  expect(() =>
    supabaseStorageConfig({
      ...config,
      supabaseUrl: config.supabaseUrl + "/storage/v1",
    }),
  ).toThrow("project base URL");
  expect(() =>
    supabaseStorageConfig({ ...config, supabaseKey: "sb_publishable_test" }),
  ).toThrow("backend secret");
});
it("surfaces missing bucket, permission and MIME errors separately", async () => {
  const adapter = createStorage({ config, rootDir: "." });
  for (const [error, code] of [
    [
      { message: "Bucket not found", statusCode: "400" },
      "STORAGE_BUCKET_MISSING",
    ],
    [
      {
        message: "new row violates row-level security policy",
        statusCode: "403",
      },
      "STORAGE_ACCESS_DENIED",
    ],
    [
      { message: "mime type image/webp is not supported", statusCode: "400" },
      "STORAGE_MIME_DENIED",
    ],
  ]) {
    upload.mockResolvedValueOnce({ error });
    await expect(
      adapter.upload(
        BUCKETS.branding,
        "academy/logo.webp",
        Buffer.from("test"),
        "image/webp",
      ),
    ).rejects.toMatchObject({ code });
  }
  upload.mockResolvedValueOnce({ error: null });
  await expect(
    adapter.upload(
      BUCKETS.branding,
      "academy/logo.webp",
      Buffer.from("test"),
      "image/webp",
    ),
  ).resolves.toMatchObject({ bucket: "teacher-branding", mime: "image/webp" });
});
