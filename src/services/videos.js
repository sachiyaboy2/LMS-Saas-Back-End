import { validVideoUrl } from "../utils/videoUrl.js";
import { badRequest } from "../utils/errors.js";

export const MAX_VIDEOS = 100;

/**
 * Validate and normalise a video list. Used by lesson create and by
 * PUT /lessons/:id/videos so both enforce exactly the same rules.
 */
export function normalizeVideos(input) {
  if (!Array.isArray(input)) {
    throw badRequest("VALIDATION_ERROR", "Videos must be an array.", {
      videos: "Videos must be an array.",
    });
  }

  if (input.length > MAX_VIDEOS) {
    throw badRequest("TOO_MANY_VIDEOS", `A lesson can hold at most ${MAX_VIDEOS} videos.`, {
      videos: `Maximum ${MAX_VIDEOS} videos.`,
    });
  }

  return input.map((video, index) => {
    if (!validVideoUrl(video.type, video.url)) {
      throw badRequest(
        "VIDEO_URL_INVALID",
        "Video links must be HTTPS links to YouTube or Zoom.",
        { [`videos.${index}.url`]: "Use an HTTPS YouTube or Zoom link." }
      );
    }

    return {
      title: video.title,
      type: video.type,
      url: video.url,
      description: video.description || "",
      liveAt: video.liveAt ? new Date(video.liveAt) : null,
      sortOrder: Number.isFinite(video.sortOrder) ? video.sortOrder : index,
    };
  });
}

/**
 * Apply a full video list replace: add, edit, remove and reorder in one call.
 * Existing ids keep their identity; unknown ids are rejected.
 */
export function applyVideoReplace(lesson, input) {
  const normalized = normalizeVideos(input);
  const existing = new Map((lesson.videos || []).map((v) => [String(v._id), v]));

  const next = [];
  for (let index = 0; index < normalized.length; index += 1) {
    const item = normalized[index];
    const requestedId = input[index]?.id;

    if (requestedId) {
      const current = existing.get(String(requestedId));
      if (!current) {
        throw badRequest("VIDEO_NOT_FOUND", "That video is not part of this lesson.", {
          videos: "One of the video ids does not belong to this lesson.",
        });
      }
      current.title = item.title;
      current.type = item.type;
      current.url = item.url;
      current.description = item.description;
      current.liveAt = item.liveAt;
      current.sortOrder = item.sortOrder;
      next.push(current);
    } else {
      next.push(item);
    }
  }

  lesson.videos = next;
  return lesson;
}

export default { normalizeVideos, applyVideoReplace, MAX_VIDEOS };
