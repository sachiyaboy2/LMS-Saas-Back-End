import multer from "multer";
import { detectFileType, RECEIPT_TYPES, LOGO_TYPES } from "../utils/fileType.js";
import { badRequest } from "../utils/errors.js";

const MB = 1024 * 1024;

/** Memory storage: the buffer is validated before anything is written. */
const memory = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * MB, files: 1, fields: 6 } });

export const receiptUpload = memory.single("receipt");
export const logoUpload = memory.single("logo");

/**
 * Validate size and real content. The declared mime type is never trusted.
 * Returns the detected type so the stored mime matches the bytes.
 */
export function assertUpload(file, { allowed, maxBytes, label }) {
  if (!file) {
    throw badRequest("FILE_REQUIRED", `A ${label} file is required.`, {
      file: `A ${label} file is required.`,
    });
  }

  if (file.size > maxBytes) {
    throw badRequest("FILE_TOO_LARGE", `The ${label} must be ${Math.round(maxBytes / MB)} MB or smaller.`, {
      file: `Maximum size is ${Math.round(maxBytes / MB)} MB.`,
    });
  }

  const detected = detectFileType(file.buffer);
  if (!detected || !allowed.includes(detected.mime)) {
    throw badRequest("FILE_TYPE_INVALID", `That file type is not allowed for a ${label}.`, {
      file: "Allowed types: PNG, JPEG, PDF.",
    });
  }

  return detected;
}

export const RECEIPT_RULES = { allowed: RECEIPT_TYPES, maxBytes: 5 * MB, label: "receipt" };
export const LOGO_RULES = { allowed: LOGO_TYPES, maxBytes: 2 * MB, label: "logo" };

export default { receiptUpload, logoUpload, assertUpload, RECEIPT_RULES, LOGO_RULES };
