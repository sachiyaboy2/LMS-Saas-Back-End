import { User } from "../models/index.js";
import { badRequest, conflict } from "../utils/errors.js";
import { hashPassword, verifyPassword } from "./password.js";

export async function changeAccountPassword(user, currentPassword, newPassword) {
  const account = await User.findById(user.studentAccountId || user._id).select("+passwordHash");
  if (!account || !(await verifyPassword(currentPassword, account.passwordHash))) {
    throw badRequest("CURRENT_PASSWORD_INVALID", "Your current password is incorrect.", {
      currentPassword: "Your current password is incorrect.",
    });
  }

  const passwordHash = await hashPassword(newPassword);
  const updated = await User.findOneAndUpdate(
    { _id: account._id, sessionVersion: account.sessionVersion },
    { $set: { passwordHash }, $inc: { sessionVersion: 1 } },
    { new: true },
  );
  if (!updated) throw conflict("PASSWORD_CHANGED", "The password was just changed. Sign in again.");
  return updated;
}
