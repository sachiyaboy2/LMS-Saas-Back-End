/**
 * Every error the API returns is an ApiError with a stable code.
 * The error handler never leaks stack traces.
 */
export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const badRequest = (code, message, fields) => new ApiError(400, code, message, fields);
export const unauthorized = (code = "UNAUTHENTICATED", message = "Please sign in.") =>
  new ApiError(401, code, message);
export const forbidden = (code, message, fields) => new ApiError(403, code, message, fields);
export const notFound = (code = "NOT_FOUND", message = "Not found.") =>
  new ApiError(404, code, message);
export const conflict = (code, message, fields) => new ApiError(409, code, message, fields);
export const tooMany = (code = "RATE_LIMITED", message = "Too many requests. Please wait.") =>
  new ApiError(429, code, message);
export const notReady = (code = "NOT_READY", message = "Service is not ready.") =>
  new ApiError(503, code, message);

export default ApiError;
