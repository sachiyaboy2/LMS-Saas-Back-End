/** Add one calendar year. Feb 29 clamps to Feb 28 in a non-leap year. */
export function addOneYear(from) {
  const date = new Date(from);
  const year = date.getUTCFullYear() + 1;
  const month = date.getUTCMonth();
  const day = date.getUTCDate();

  const candidate = new Date(Date.UTC(year, month, day, 0, 0, 0, 0));

  // Overflow (Feb 29 -> Mar 1) means the target year has no Feb 29.
  if (candidate.getUTCMonth() !== month) {
    return new Date(Date.UTC(year, month + 1, 0, 0, 0, 0, 0));
  }

  return candidate;
}

export function startOfTodayUtc(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function isFuture(value, now = new Date()) {
  if (!value) return false;
  return new Date(value).getTime() > now.getTime();
}

export function daysLeft(value, now = new Date()) {
  if (!value) return 0;
  const diff = new Date(value).getTime() - now.getTime();
  return Math.max(0, Math.ceil(diff / (24 * 60 * 60 * 1000)));
}

export function iso(value) {
  if (!value) return null;
  return new Date(value).toISOString();
}

export default { addOneYear, startOfTodayUtc, isFuture, daysLeft, iso };
