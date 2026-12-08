import { ApiError } from "../utils/errors.js";

/** 404 for anything that did not match a route. */
export function notFoundHandler(req, _res, next) {
  next(new ApiError(404, "NOT_FOUND", `No route for ${req.method} ${req.path}`));
}

/**
 * The only place errors become responses. Shape is fixed by the contract:
 * { error: { code, message, fields? } }. No stack traces ever leave the process.
 */
export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  let status = 500;
  let code = "INTERNAL_ERROR";
  let message = "Something went wrong. Please try again.";
  let fields;

  if (error instanceof ApiError) {
    status = error.status;
    code = error.code;
    message = error.message;
    fields = error.fields;
  } else if (error?.name === "ValidationError" && error?.errors) {
    status = 400;
    code = "VALIDATION_ERROR";
    message = "Please check the highlighted fields.";
    fields = {};
    for (const [key, value] of Object.entries(error.errors)) {
      fields[key] = value.message;
    }
  } else if (error?.name === "CastError") {
    status = 400;
    code = "VALIDATION_ERROR";
    message = "Invalid identifier.";
  } else if (error?.code === 11000) {
    status = 409;
    const key = Object.keys(error.keyValue || {})[0] || "field";
    if (key === "slug") {
      code = "SLUG_ALREADY_EXISTS";
      message = "That academy address is already taken.";
    } else if (key === "email") {
      code = "EMAIL_ALREADY_EXISTS";
      message = "That email is already registered.";
    } else if (key === "studentId") {
      code = "ENROLLMENT_EXISTS";
      message = "You have already requested this course.";
    } else {
      code = "CONFLICT";
      message = "That record already exists.";
    }
    fields = { [key]: message };
  } else if (error?.type === "entity.parse.failed") {
    status = 400;
    code = "INVALID_JSON";
    message = "The request body is not valid JSON.";
  } else if (error?.type === "entity.too.large") {
    status = 413;
    code = "BODY_TOO_LARGE";
    message = "The request body is too large.";
  } else if (error?.code === "LIMIT_FILE_SIZE") {
    status = 413;
    code = "FILE_TOO_LARGE";
    message = "That file is larger than the allowed size.";
  } else if (error?.code === "LIMIT_UNEXPECTED_FILE") {
    status = 400;
    code = "FILE_FIELD_INVALID";
    message = "Unexpected upload field.";
  }

  if (status >= 500) {
    // Message only: never log bodies, passwords, identity numbers or session ids.
    console.error(`[error] ${req.method} ${req.path} ${error?.message || error}`);
  }

  const body = { error: { code, message } };
  if (fields && Object.keys(fields).length) body.error.fields = fields;

  res.status(status).json(body);
}

export default { errorHandler, notFoundHandler };
