import mongoose from "mongoose";

export const objectIdPattern = /^[a-f0-9]{24}$/i;

export function isObjectId(value) {
  return typeof value === "string" && objectIdPattern.test(value);
}

export function toObjectId(value) {
  return new mongoose.Types.ObjectId(value);
}

/** Same academy only. A URL id never grants access. */
export function sameAcademy(a, b) {
  if (!a || !b) return false;
  return String(a) === String(b);
}

export function idString(value) {
  if (!value) return null;
  return String(value._id || value);
}

export default { isObjectId, toObjectId, sameAcademy, idString, objectIdPattern };
