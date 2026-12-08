import mongoose from "mongoose";
import {
  Academy, Asset, AuditEvent, User, Course, ClassBatch, Lesson,
  Enrollment, PaymentSubmission, Subscription,
} from "../models/index.js";
import { AccessRequest } from "../models/AccessRequest.js";
import { BUCKETS } from "./storage.js";
import { withAcademyWriteLock, withStudentAccountLock } from "./planLimits.js";
import { conflict, notFound } from "../utils/errors.js";

async function removeAssets(filter, storage) {
  const assets = await Asset.find(filter).select("bucket path");
  // Keep the metadata on a Storage error so the same delete can be retried.
  for (let i = 0; i < assets.length; i += 8) {
    await Promise.all(assets.slice(i, i + 8).map(({ bucket, path }) => storage.remove(bucket, path)));
  }
  await Asset.deleteMany({ _id: { $in: assets.map((asset) => asset._id) } });
}

async function removeRelatedRecords(filter, storage, extraAssetFilter) {
  const payments = await PaymentSubmission.find(filter).select("assetId");
  const assetFilter = { academyId: filter.academyId, _id: { $in: payments.map((p) => p.assetId).filter(Boolean) } };
  if (extraAssetFilter) assetFilter.$or = [{ _id: assetFilter._id }, extraAssetFilter];
  if (extraAssetFilter) delete assetFilter._id;
  await removeAssets(assetFilter, storage);
  await Promise.all([
    AccessRequest.deleteMany(filter), Enrollment.deleteMany(filter), PaymentSubmission.deleteMany(filter),
  ]);
}

function deleteSessions(field, id) {
  // connect-mongo stores the session as JSON text with the default serializer.
  return mongoose.connection.collection("sessions").deleteMany({
    session: new RegExp(`"${field}":"${id}"`),
  });
}

async function removeStudent(student, storage) {
  const { _id, academyId, studentAccountId } = student;
  const accountId = studentAccountId || _id;
  return withStudentAccountLock(accountId, async () => {
    await User.updateOne({ _id, academyId }, { $set: { deletionPending: true } });
    await removeRelatedRecords({ academyId, studentId: _id }, storage, { ownerId: _id });
    await AuditEvent.deleteMany({ academyId, $or: [{ actorId: _id }, { entityType: "User", entityId: _id }] });
    await deleteSessions("userId", _id);

    if (!studentAccountId && await User.exists({ studentAccountId: _id })) {
      // The credential anchor must survive a removal from its first academy.
      // Strip that academy's student profile and keep only shared sign-in data.
      await User.updateOne({ _id, academyId }, {
        $set: { academyId: null, name: "Student", phone: "", deletionPending: false },
        $unset: { studentProfile: 1, lastLoginAt: 1 },
      });
      return;
    }
    await User.deleteOne({ _id, academyId });
    if (studentAccountId && !(await User.exists({ studentAccountId }))) {
      await User.deleteOne({ _id: studentAccountId, academyId: null, role: "student" });
    }
  });
}

export const deleteStudent = (academyId, id, storage) => withAcademyWriteLock(academyId, async () => {
  const student = await User.findOne({ _id: id, academyId, role: "student" });
  if (!student) throw notFound("STUDENT_NOT_FOUND", "That student does not exist.");
  await removeStudent(student, storage);
});

export const deleteCourse = (academyId, id, storage) => withAcademyWriteLock(academyId, async () => {
  const course = await Course.findOneAndUpdate(
    { _id: id, academyId }, { $set: { status: "archived", deletionPending: true } },
  );
  if (!course) throw notFound("COURSE_NOT_FOUND", "That course does not exist.");
  const filter = { academyId, courseId: id };
  await removeRelatedRecords(filter, storage);
  await Promise.all([ClassBatch.deleteMany(filter), Lesson.deleteMany(filter)]);
  await Course.deleteOne({ _id: id, academyId });
});

export async function deleteRejectedAcademy(id, storage) {
  if (!(await Academy.exists({ _id: id }))) throw notFound("ACADEMY_NOT_FOUND", "That academy does not exist.");
  return withAcademyWriteLock(id, async () => {
    const academy = await Academy.findOne({ _id: id, applicationStatus: "rejected" });
    if (!academy) throw conflict("ACADEMY_NOT_REJECTED", "Only rejected academies can be permanently deleted.");
    const filter = { academyId: academy._id };
    const students = await User.find({ ...filter, role: "student" });
    for (const student of students) await removeStudent(student, storage);
    await removeAssets(filter, storage);
    const receipt = academy.onboarding?.receipt;
    if (receipt?.path) await storage.remove(receipt.bucket || BUCKETS.receipts, receipt.path);
    await Promise.all([
      Course.deleteMany(filter), ClassBatch.deleteMany(filter), Lesson.deleteMany(filter),
      Enrollment.deleteMany(filter), PaymentSubmission.deleteMany(filter), Subscription.deleteMany(filter),
      AccessRequest.deleteMany(filter), AuditEvent.deleteMany(filter), deleteSessions("academyId", academy._id),
    ]);
    await User.deleteMany(filter);
    await Academy.deleteOne({ _id: academy._id, applicationStatus: "rejected" });
  });
}
