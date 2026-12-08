import { createClient } from "@supabase/supabase-js";
import { config } from "../src/config/index.js";
import { BUCKETS, supabaseStorageConfig } from "../src/services/storage.js";

const expected = [
  [BUCKETS.branding, true, 2, ["image/png", "image/jpeg", "image/webp"]],
  [BUCKETS.receipts, false, 5, ["image/png", "image/jpeg", "application/pdf"]],
  [BUCKETS.subscriptions, false, 5, ["image/png", "image/jpeg", "application/pdf"]],
  [BUCKETS.lessons, false, 5, ["application/pdf"]],
];

try {
  const { url, key } = supabaseStorageConfig(config);
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, options) =>
        fetch(input, { ...options, signal: AbortSignal.timeout(8000) }),
    },
  });
  console.log("Checking Supabase Storage buckets in " + new URL(url).hostname);
  if (process.argv.includes("--create-missing")) {
    const { data: buckets, error } = await client.storage.listBuckets();
    if (error || !buckets) {
      const status = Number(error?.status || error?.statusCode);
      throw new Error(
        "Bucket creation skipped. The Storage bucket list could not be read" +
          (status ? " (HTTP " + status + ")." : "."),
      );
    }
    const existing = new Set(buckets.map((bucket) => bucket.id));
    for (const [name, isPublic, sizeMB, types] of expected) {
      if (existing.has(name)) continue;
      const { error: createError } = await client.storage.createBucket(name, {
        public: isPublic,
        fileSizeLimit: sizeMB * 1024 * 1024,
        allowedMimeTypes: types,
      });
      console.log(
        name + (createError ? ": could not create bucket." : ": created."),
      );
      if (createError) process.exitCode = 1;
    }
  }
  const results = await Promise.all(
    expected.map(async ([name, isPublic, sizeMB, types]) => {
      const { data, error } = await client.storage.getBucket(name);
      if (error || !data) {
        const status = Number(error?.status || error?.statusCode);
        const message = String(error?.message || "").toLowerCase();
        if (status === 404 || message.includes("bucket not found"))
          return [name, "Bucket is missing in this Supabase project."];
        if (
          status === 401 ||
          status === 403 ||
          message.includes("key") ||
          message.includes("row-level")
        ) {
          return [
            name,
            "Supabase rejected the credentials. Check the project's backend secret or service_role key.",
          ];
        }
        if (
          !status &&
          (message.includes("fetch") ||
            message.includes("network") ||
            message.includes("timeout"))
        ) {
          return [
            name,
            "Could not connect to Supabase Storage. Check the network and project status.",
          ];
        }
        return [
          name,
          "Cannot read bucket" +
            (status ? " (HTTP " + status + ")" : "") +
            ". Check the project and Storage settings.",
        ];
      }
      if (data.public !== isPublic)
        return [
          name,
          "Set bucket visibility to " + (isPublic ? "Public." : "Private."),
        ];
      if (
        data.file_size_limit != null &&
        data.file_size_limit < sizeMB * 1024 * 1024
      ) {
        return [name, "Set the bucket limit to at least " + sizeMB + " MB."];
      }
      const allowed = data.allowed_mime_types || [];
      const missing = allowed.length
        ? types.filter(
            (type) =>
              !allowed.includes(type) &&
              !allowed.includes(type.split("/")[0] + "/*") &&
              !allowed.includes("*/*"),
          )
        : [];
      if (missing.length)
        return [name, "Allow these MIME types: " + missing.join(", ")];
      return [name, null];
    }),
  );
  for (const [name, problem] of results) {
    console.log(name + ": " + (problem || "OK"));
    if (problem) process.exitCode = 1;
  }
} catch (error) {
  console.error(
    error.code === "STORAGE_NOT_CONFIGURED" ||
      error.message.startsWith("Bucket creation skipped.")
      ? error.message
      : "Could not reach Supabase Storage.",
  );
  process.exitCode = 1;
}
