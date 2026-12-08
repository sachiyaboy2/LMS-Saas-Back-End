import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { ApiError } from "../utils/errors.js";

export const BUCKETS = {
  branding: "teacher-branding",
  receipts: "payment-slips",
  subscriptions: "subscription-slips",
  lessons: "lesson-files",
};

const PUBLIC_BUCKETS = new Set([BUCKETS.branding]);

/**
 * Local development adapter. Files live under server/.uploads and are served
 * by the API through a short-lived signed token. This is dev only: it is
 * announced with a console warning and `storage: "local-dev"` on /api/ready.
 */
function createLocalAdapter({ rootDir, apiPublicUrl, secret, ttl }) {
  const base = path.join(rootDir, ".uploads");

  const sign = (payload) => {
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const mac = crypto
      .createHmac("sha256", secret)
      .update(body)
      .digest("base64url");
    return `${body}.${mac}`;
  };

  const verify = (token) => {
    const [body, mac] = String(token || "").split(".");
    if (!body || !mac)
      throw new ApiError(403, "ASSET_FORBIDDEN", "This link is not valid.");

    const expected = crypto
      .createHmac("sha256", secret)
      .update(body)
      .digest("base64url");
    const a = Buffer.from(mac);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new ApiError(403, "ASSET_FORBIDDEN", "This link is not valid.");
    }

    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload.exp || payload.exp * 1000 < Date.now()) {
      throw new ApiError(
        403,
        "ASSET_LINK_EXPIRED",
        "This link has expired. Request a new one.",
      );
    }
    return payload;
  };

  const safePath = (bucket, objectPath) => {
    if (!Object.values(BUCKETS).includes(bucket)) {
      throw new ApiError(
        400,
        "ASSET_BUCKET_INVALID",
        "Unknown storage bucket.",
      );
    }
    const bucketRoot = path.resolve(base, bucket);
    const resolved = path.resolve(bucketRoot, objectPath);
    if (!resolved.startsWith(bucketRoot + path.sep)) {
      throw new ApiError(400, "ASSET_PATH_INVALID", "Invalid storage path.");
    }
    return resolved;
  };

  async function readFile(file) {
    try {
      return await fs.readFile(file);
    } catch (error) {
      if (error.code === "ENOENT") throw new ApiError(404, "ASSET_NOT_FOUND", "That file is no longer available.");
      throw error;
    }
  }

  return {
    mode: "local-dev",

    async upload(bucket, objectPath, buffer, mime) {
      const full = safePath(bucket, objectPath);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, buffer);
      return { bucket, path: objectPath, mime };
    },

    async signedUrl(bucket, objectPath, seconds = ttl) {
      const token = sign({
        b: bucket,
        p: objectPath,
        exp: Math.floor(Date.now() / 1000) + seconds,
      });
      return {
        url: `${apiPublicUrl}/api/dev-assets/${token}`,
        expiresIn: seconds,
      };
    },

    publicUrl(bucket, objectPath) {
      if (!PUBLIC_BUCKETS.has(bucket)) return null;
      return `${apiPublicUrl}/api/dev-public/${bucket}/${objectPath}`;
    },

    async remove(bucket, objectPath) {
      const full = safePath(bucket, objectPath);
      await fs.rm(full, { force: true });
    },

    /** Used by the dev-only signed asset route. */
    async readSigned(token) {
      const payload = verify(token);
      const full = safePath(payload.b, payload.p);
      const buffer = await readFile(full);
      return { buffer, bucket: payload.b, path: payload.p };
    },

    async readPublic(bucket, objectPath) {
      if (!PUBLIC_BUCKETS.has(bucket)) {
        throw new ApiError(403, "ASSET_FORBIDDEN", "This file is private.");
      }
      const full = safePath(bucket, objectPath);
      return readFile(full);
    },
  };
}

/** Supabase Storage. Service credentials never reach the browser. */
function createSupabaseAdapter({ url, key, ttl }) {
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const fail = (message) => new ApiError(502, "STORAGE_UNAVAILABLE", message);

  return {
    mode: "supabase",

    async upload(bucket, objectPath, buffer, mime) {
      const { error } = await client.storage
        .from(bucket)
        .upload(objectPath, buffer, { contentType: mime, upsert: false });
      if (error) {
        const status = Number(error.status || error.statusCode);
        const details = String(error.message || "").toLowerCase();
        if (
          (details.includes("bucket") && details.includes("not found")) ||
          status === 404
        ) {
          throw new ApiError(
            502,
            "STORAGE_BUCKET_MISSING",
            `Storage bucket "${bucket}" was not found. Create it in Supabase Storage for the same project.`,
          );
        }
        if (
          status === 401 ||
          status === 403 ||
          details.includes("row-level security") ||
          details.includes("jwt")
        ) {
          throw new ApiError(
            502,
            "STORAGE_ACCESS_DENIED",
            "Supabase denied the upload. Check the server secret key and project URL.",
          );
        }
        if (status === 413 || details.includes("maximum allowed size")) {
          throw new ApiError(
            413,
            "STORAGE_FILE_TOO_LARGE",
            `The "${bucket}" bucket rejected the file size. Check its upload limit.`,
          );
        }
        if (details.includes("mime") || details.includes("content type")) {
          throw new ApiError(
            400,
            "STORAGE_MIME_DENIED",
            `The "${bucket}" bucket does not allow ${mime}. Check its allowed MIME types.`,
          );
        }
        throw fail(
          `Upload to "${bucket}" failed. Check the Supabase project and Storage settings.`,
        );
      }
      return { bucket, path: objectPath, mime };
    },

    async signedUrl(bucket, objectPath, seconds = ttl) {
      const { data, error } = await client.storage
        .from(bucket)
        .createSignedUrl(objectPath, seconds);
      if (error || !data?.signedUrl)
        throw fail("Could not sign the file link.");
      return { url: data.signedUrl, expiresIn: seconds };
    },

    publicUrl(bucket, objectPath) {
      if (!PUBLIC_BUCKETS.has(bucket)) return null;
      return client.storage.from(bucket).getPublicUrl(objectPath).data
        .publicUrl;
    },

    async remove(bucket, objectPath) {
      const { error } = await client.storage.from(bucket).remove([objectPath]);
      if (error) throw fail("Could not remove the file.");
    },
  };
}

/**
 * Pick the adapter. Production without Supabase keys fails fast.
 */
export function supabaseStorageConfig(config) {
  if (
    !config.supabaseUrl ||
    !config.supabaseKey ||
    config.supabaseKey.startsWith("sb_publishable_")
  ) {
    throw new ApiError(
      503,
      "STORAGE_NOT_CONFIGURED",
      "Set the Supabase project URL and a backend secret or service_role key together.",
    );
  }
  let url;
  try {
    url = new URL(config.supabaseUrl);
  } catch {
    /* validated below */
  }
  if (
    !url ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        !config.isProduction &&
        ["localhost", "127.0.0.1"].includes(url.hostname)
      ))
  ) {
    throw new ApiError(
      503,
      "STORAGE_NOT_CONFIGURED",
      "SUPABASE_URL must be the project base URL, such as https://your-project-ref.supabase.co.",
    );
  }
  return { url: url.origin, key: config.supabaseKey };
}

export function createStorage({ config, rootDir }) {
  if (config.supabaseUrl || config.supabaseKey) {
    const { url, key } = supabaseStorageConfig(config);
    return createSupabaseAdapter({
      url,
      key,
      ttl: config.signedUrlTtl,
    });
  }

  if (config.isProduction) {
    throw new ApiError(
      503,
      "STORAGE_NOT_CONFIGURED",
      "Supabase Storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
    );
  }

  console.warn(
    "[storage] WARNING: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set. " +
      "Using the LOCAL-DEV disk adapter under server/.uploads. " +
      "This is development only and is NOT Supabase. Do not use it in production.",
  );

  return createLocalAdapter({
    rootDir,
    apiPublicUrl: config.apiPublicUrl,
    secret: config.sessionSecret || "zavlea-local-dev-storage",
    ttl: config.signedUrlTtl,
  });
}

/** Server-generated object path. The client never chooses it. */
export function buildAssetPath(kind, academyId, ext) {
  const stamp = new Date().toISOString().slice(0, 10);
  const random = crypto.randomBytes(12).toString("hex");
  const scope = academyId ? String(academyId) : "platform";
  return `${scope}/${kind}/${stamp}/${random}.${ext}`;
}

export default { createStorage, buildAssetPath, BUCKETS };
