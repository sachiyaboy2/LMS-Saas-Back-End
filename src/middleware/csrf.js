import { forbidden } from "../utils/errors.js";

const MUTATIONS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * CSRF defence for cookie sessions:
 *  - every mutation must carry X-Zavlea: 1 (a header a cross-site form cannot set)
 *  - when an Origin header is present it must be an allowed origin
 */
export function csrfProtection(allowedOrigins) {
  const allowed = new Set(allowedOrigins);

  return (req, _res, next) => {
    if (!MUTATIONS.has(req.method)) return next();

    const origin = req.get("origin");
    if (origin && !allowed.has(origin.replace(/\/+$/, ""))) {
      return next(forbidden("ORIGIN_NOT_ALLOWED", "This request came from an untrusted origin."));
    }

    if (req.get("x-zavlea") !== "1") {
      return next(forbidden("CSRF_HEADER_MISSING", "Missing the X-Zavlea request header."));
    }

    return next();
  };
}

export default csrfProtection;
