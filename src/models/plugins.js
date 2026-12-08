/**
 * Safety net: anything that accidentally reaches res.json() still loses its
 * id plumbing, password hash and identity number. API responses are built by
 * explicit serializers, not by this transform.
 */
export function publicJson(schema) {
  schema.set("toJSON", {
    virtuals: true,
    versionKey: false,
    transform(_doc, ret) {
      if (ret._id) ret.id = String(ret._id);
      delete ret._id;
      delete ret.__v;
      delete ret.passwordHash;
      delete ret.studentAccountId;
      delete ret.onboarding;
      if (ret.studentProfile) delete ret.studentProfile.identityNumber;
      return ret;
    },
  });
}

export default publicJson;
