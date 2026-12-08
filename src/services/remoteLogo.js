import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { LOGO_RULES } from "../middleware/upload.js";
import { badRequest } from "../utils/errors.js";

const reserved = new BlockList();
for (const [network, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
]) reserved.addSubnet(network, bits);

function validUrl(value) {
  let url;
  try { url = new URL(value); } catch {}
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port ||
      !url.hostname.includes(".") || isIP(url.hostname)) {
    throw badRequest("LOGO_URL_INVALID", "Enter a direct HTTPS image URL from a public website.");
  }
  return url;
}

async function getImage(url, address, signal) {
  return new Promise((resolve, reject) => {
    // Resolve before connecting and use that checked address for this connection.
    // HTTPS still checks the certificate against the original hostname.
    const req = request(url, {
      signal, agent: false, family: 4, lookup: (_name, _options, done) => done(null, address, 4),
      headers: { Accept: "image/png,image/jpeg,image/webp" },
    }, async (res) => {
      try {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.destroy();
          return resolve({ redirect: new URL(res.headers.location, url).href });
        }
        const mime = String(res.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
        if (res.statusCode !== 200 || !LOGO_RULES.allowed.includes(mime)) {
          res.destroy();
          throw badRequest("LOGO_URL_UNREADABLE", "This link must open a PNG, JPEG or WebP image directly.");
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of res) {
          size += chunk.length;
          if (size > LOGO_RULES.maxBytes) throw badRequest("FILE_TOO_LARGE", "The logo must be 2 MB or smaller.");
          chunks.push(chunk);
        }
        resolve({ file: { buffer: Buffer.concat(chunks), size, originalname: "imported-logo" } });
      } catch (error) {
        res.destroy();
        reject(error);
      }
    });
    req.on("error", reject);
    req.end();
  });
}

export async function downloadLogo(input) {
  const signal = AbortSignal.timeout(10000);
  let url = validUrl(input);
  try {
    for (let hops = 0; hops < 4; hops += 1) {
      signal.throwIfAborted();
      const addresses = await Promise.race([
        lookup(url.hostname, { all: true, family: 4 }),
        delay(2500, undefined, { ref: false }).then(() => { throw new Error("DNS lookup timed out."); }),
      ]);
      if (!addresses.length || addresses.some(({ address }) => reserved.check(address))) {
        throw badRequest("LOGO_URL_INVALID", "The logo must be hosted on a public website.");
      }
      const result = await getImage(url, addresses[0].address, signal);
      if (result.file) return result.file;
      url = validUrl(result.redirect);
    }
  } catch (error) {
    if (error.status === 400) throw error;
  }
  throw badRequest("LOGO_URL_UNREADABLE", "Could not download the image. Check its direct URL or upload the file.");
}
