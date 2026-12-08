import { Academy, Asset } from "../models/index.js";

/** Public branding logo URL, or null. Private buckets never get a public URL. */
export async function resolveLogoUrl(academy, storage) {
  const assetId = academy?.branding?.logoAssetId;
  if (!assetId || !storage) return null;

  const asset = await Asset.findById(assetId);
  if (!asset) return null;

  return storage.publicUrl(asset.bucket, asset.path);
}

export async function findPublicAcademyBySlug(slug) {
  return Academy.findOne({ slug: String(slug || "").toLowerCase() });
}

export default { resolveLogoUrl, findPublicAcademyBySlug };
