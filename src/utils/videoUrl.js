const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "www.youtu.be",
  "www.youtube-nocookie.com",
  "youtube-nocookie.com",
]);

/** HTTPS only, no credentials in the URL, and an allow-listed host per type. */
export function validVideoUrl(type, value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    if (url.username || url.password) return false;

    if (type === "youtube") return YOUTUBE_HOSTS.has(url.hostname);
    if (type === "zoom") return url.hostname === "zoom.us" || url.hostname.endsWith(".zoom.us");
    return false;
  } catch {
    return false;
  }
}

export default validVideoUrl;
