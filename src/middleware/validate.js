import { badRequest } from "../utils/errors.js";

function fieldsFromZod(error) {
  const fields = {};
  for (const issue of error.issues || []) {
    const key = (issue.path || []).join(".") || "_";
    if (!fields[key]) fields[key] = issue.message;
  }
  return fields;
}

/** Zod on every body. Parsed data replaces req.body so defaults apply. */
export const validateBody = (schema) => (req, _res, next) => {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) {
    return next(
      badRequest("VALIDATION_ERROR", "Please check the highlighted fields.", fieldsFromZod(result.error))
    );
  }
  req.body = result.data;
  return next();
};

/** Zod on query strings. Parsed data lands on req.query validated copy. */
export const validateQuery = (schema) => (req, _res, next) => {
  const result = schema.safeParse(req.query ?? {});
  if (!result.success) {
    return next(
      badRequest("VALIDATION_ERROR", "Please check the query parameters.", fieldsFromZod(result.error))
    );
  }
  req.validatedQuery = result.data;
  return next();
};

/** Zod on route params, mainly ObjectId shape. */
export const validateParams = (schema) => (req, _res, next) => {
  const result = schema.safeParse(req.params ?? {});
  if (!result.success) {
    return next(
      badRequest("VALIDATION_ERROR", "Invalid identifier.", fieldsFromZod(result.error))
    );
  }
  req.validatedParams = result.data;
  return next();
};

export default { validateBody, validateQuery, validateParams };
