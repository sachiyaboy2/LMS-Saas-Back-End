/**
 * Detect the real file type from magic bytes. The declared mime type and the
 * file extension are never trusted on their own.
 */
export function detectFileType(buffer) {
  if (!buffer || buffer.length < 8) return null;

  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { ext: "png", mime: "image/png" };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }
  if (buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    return { ext: "pdf", mime: "application/pdf" };
  }
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { ext: "webp", mime: "image/webp" };
  }

  return null;
}

export const RECEIPT_TYPES = ["image/png", "image/jpeg", "application/pdf"];
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];

export default detectFileType;
