import { Academy, Subscription, User } from "../models/index.js";
import { sessionPayload } from "./serialize.js";
import { resolveLogoUrl } from "./branding.js";

/** Promisified session regeneration, used at login. */
export function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => (error ? reject(error) : resolve()));
  });
}

export function destroySession(req) {
  return new Promise((resolve) => {
    if (!req.session) return resolve();
    req.session.destroy((error) => (error ? reject(error) : resolve()));
  });
}

export function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => (error ? reject(error) : resolve()));
  });
}

/** Build the /api/me payload for a user, including their academy context. */
export async function buildSessionPayload(user, storage) {
  if (!user.academyId) {
    return sessionPayload(user, null, null);
  }

  const [academy, subscription] = await Promise.all([
    Academy.findById(user.academyId),
    Subscription.findOne({ academyId: user.academyId }),
  ]);

  const logoUrl = await resolveLogoUrl(academy, storage);
  return sessionPayload(user, academy, subscription, { logoUrl });
}

/** Start a session for a verified user. Always regenerates first. */
export async function startSession(req, user, account = user) {
  await regenerateSession(req);
  req.session.userId = String(user._id);
  req.session.sessionVersion = user.sessionVersion;
  req.session.accountVersion = account.sessionVersion;
  req.session.academyId = user.academyId ? String(user.academyId) : null;
  await saveSession(req);
}

export async function touchLogin(user) {
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
}

export default {
  regenerateSession,
  destroySession,
  saveSession,
  buildSessionPayload,
  startSession,
  touchLogin,
};
