/**
 * Identity numbers are private. Lists, overviews, enrollments, sessions and
 * analytics only ever see the masked form.
 */
export function maskIdentity(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (raw.length <= 8) return "****";
  return `${raw.slice(0, 4)}****${raw.slice(-4)}`;
}

export default maskIdentity;
