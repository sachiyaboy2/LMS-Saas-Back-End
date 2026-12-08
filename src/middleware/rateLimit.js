import rateLimit from "express-rate-limit";

const payload = (message) => ({
  error: { code: "RATE_LIMITED", message },
});

/**
 * Limits from the contract: 10 auth attempts and 300 general requests per
 * 15 minutes per IP. Both are configurable so the test suite can run.
 */
export function createRateLimits(config) {
  const windowMs = 15 * 60 * 1000;

  const general = rateLimit({
    windowMs,
    limit: config.rateLimitGeneral,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: payload("Too many requests. Please wait a few minutes."),
  });

  const auth = rateLimit({
    windowMs,
    limit: config.rateLimitAuth,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: payload("Too many attempts. Please wait 15 minutes and try again."),
  });

  return { general, auth };
}

export default createRateLimits;
