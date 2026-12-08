const int = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const list = (value, fallback) => {
  const raw = value && value.trim() ? value : fallback;
  return raw
    .split(",")
    .map((entry) => entry.trim().replace(/\/+$/, ""))
    .filter(Boolean);
};

export function readConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || "development";

  return {
    nodeEnv,
    isProduction: nodeEnv === "production",
    isTest: nodeEnv === "test",
    port: int(env.PORT, 4000),
    mongoUri: env.MONGODB_URI || "mongodb://127.0.0.1:27017/zavlea_v3",
    sessionSecret: env.SESSION_SECRET || "",
    appOrigins: list(env.APP_ORIGIN, "http://localhost:5173"),
    appPublicUrl: (env.APP_PUBLIC_URL || "http://localhost:5173").replace(/\/+$/, ""),
    apiPublicUrl: (env.API_PUBLIC_URL || `http://localhost:${int(env.PORT, 4000)}`).replace(/\/+$/, ""),
    trustProxy: env.TRUST_PROXY === "1",
    supabaseUrl: (env.SUPABASE_URL || "").trim(),
    supabaseKey: (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || "").trim(),
    signedUrlTtl: int(env.SIGNED_URL_TTL_SECONDS, 300),
    rateLimitGeneral: int(env.RATE_LIMIT_GENERAL, 300),
    rateLimitAuth: int(env.RATE_LIMIT_AUTH, 10),
    examYearMin: int(env.EXAM_YEAR_MIN, 2024),
    examYearMax: int(env.EXAM_YEAR_MAX, 2035),
    seedAdminEmail: env.SEED_ADMIN_EMAIL || "admin@zavlea.local",
    seedAdminPassword: env.SEED_ADMIN_PASSWORD || "",
    seedDemoPassword: env.SEED_DEMO_PASSWORD || "Demo123456",
  };
}

export const config = readConfig();

export default config;
