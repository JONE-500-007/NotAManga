const { pipeline } = require("stream/promises");
const express = require("express");
const pool = require("../db/pool");
const { optionalAuth } = require("../middleware/auth");
const { canViewManga } = require("../utils/mangaVisibility");
const { getObject, getPresignedGetUrl } = require("../utils/r2Client");
const { edgeMaxAge } = require("../utils/edgeCache");
const { MAX_ID } = require("../utils/validation");

// Everything under uploads/manga/<id>/... and uploads/novel/<id>/... belongs
// to a specific work and has to respect that work's privacy the same way the
// JSON API does (is_private / manga_visible_roles / uploader / admin). The R2
// bucket is private, so nothing is fetchable without going through here.
//
// Two ways out, depending on who may see the file:
//   - Public works, and everything with no privacy concept (avatars, banners,
//     link site icons, static UI icons, shipped defaults), are streamed from
//     here with long cache headers. Cloudflare and the browser then keep the
//     bytes under this same URL, so only the first view reaches this server.
//   - Private works keep getting a no-store redirect to a short-lived signed
//     R2 URL. Those must never land in a shared cache.
const router = express.Router();

// A bare `res.status(404).end()` has no Content-Type and an empty body, which
// iOS browsers treat as an unknown file and offer to download ("-1 bytes")
// instead of showing anything — e.g. when a restored tab reopens a private
// page's image after the session cookie has expired. A top-level navigation
// gets sent to the work's own page instead, where the SPA can show its normal
// private/log-in state; an <img> request just gets a typed 404.
function denyWorkFile(req, res, mangaId) {
  res.set("Cache-Control", "no-store");
  if (req.get("Sec-Fetch-Dest") === "document") return res.redirect(`/manga/${mangaId}`);
  res.status(404).type("text/plain").send("Not found");
}

// RegExp routes (rather than Express path-pattern strings) sidestep
// path-to-regexp's wildcard/custom-regex syntax entirely, so these don't
// need to track which syntax the installed Express major version expects.
const UPLOAD_WORK_PATH = /^\/uploads\/(manga|novel)\/(\d+)\/(.+)$/;
const UPLOAD_PUBLIC_PATH = /^\/uploads\/(users|link-site-icons|image_icon|defaults)\/(.+)$/;

// The type comes from the stored extension (which the upload code derived
// from the file's magic bytes), never from R2's own Content-Type: that one is
// whatever the uploader's client claimed, and these responses are same-origin,
// so a "text/html" there would be stored XSS. Anything unlisted downloads.
const CONTENT_TYPES = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

const ONE_YEAR = 365 * 24 * 60 * 60;
const ONE_DAY = 24 * 60 * 60;
// Uploads are always saved under a fresh UUID, so a URL containing one never
// changes content. The shipped assets (defaults/, image_icon/) have fixed
// names and can be replaced in place, so they only get a day.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
// "manga/5/../6/x" would pass the check for work 5 and read a file of work 6.
const DOT_SEGMENT = /(^|\/|%2f)(\.|%2e){1,2}(\/|%2f|$)/i;

function sendFileNotFound(res) {
  res.set("Cache-Control", "no-store").status(404).type("text/plain").send("Not found");
}

async function sendObject(req, res, key, cacheControl) {
  let object;
  try {
    object = await getObject(key, {
      ifNoneMatch: req.get("If-None-Match"),
      headOnly: req.method === "HEAD",
    });
  } catch (err) {
    const status = err.$metadata?.httpStatusCode;
    if (status === 304) return res.set("Cache-Control", cacheControl).status(304).end();
    if (status === 404) return sendFileNotFound(res);
    throw err;
  }

  const contentType = CONTENT_TYPES[key.split(".").pop().toLowerCase()];
  res.set("Content-Type", contentType || "application/octet-stream");
  if (!contentType) res.set("Content-Disposition", "attachment");
  res.set("Cache-Control", cacheControl);
  if (object.ContentLength !== undefined) res.set("Content-Length", String(object.ContentLength));
  if (object.ETag) res.set("ETag", object.ETag);

  if (req.method === "HEAD") return res.end();
  try {
    await pipeline(object.Body, res);
  } catch (err) {
    // Headers are already out, so there's no error page to send. A reader
    // flipping past a page mid-download lands here too, which isn't an error.
    if (err.code !== "ERR_STREAM_PREMATURE_CLOSE") console.error(`Streaming ${key} failed`, err);
  }
}

async function servePublicWorkFile(req, res, next) {
  const [, workType, mangaId, relPath] = req.path.match(UPLOAD_WORK_PATH);
  if (DOT_SEGMENT.test(relPath) || Number(mangaId) > MAX_ID) return denyWorkFile(req, res, mangaId);

  const mangaResult = await pool.query(
    "SELECT id, uploader_id, is_private FROM manga WHERE id = $1 AND work_type = $2",
    [mangaId, workType]
  );
  const manga = mangaResult.rows[0];
  if (!manga) return denyWorkFile(req, res, mangaId);

  const key = `${workType}/${mangaId}/${relPath}`;
  if (manga.is_private) {
    req.privateFile = { manga, key };
    return next();
  }
  await sendObject(req, res, key, `public, max-age=${ONE_YEAR}, s-maxage=${edgeMaxAge()}, immutable`);
}

async function servePrivateWorkFile(req, res) {
  const { manga, key } = req.privateFile;
  const rolesResult = await pool.query("SELECT role FROM manga_visible_roles WHERE manga_id = $1", [manga.id]);
  if (!canViewManga(req.user, manga, rolesResult.rows.map((r) => r.role))) {
    return denyWorkFile(req, res, manga.id);
  }

  // The signed URL expires in a few minutes, so this redirect must never be
  // cached (by Cloudflare's edge or the browser) — a cached redirect would
  // hand out an already-expired signature and R2 would reject it.
  const url = await getPresignedGetUrl(key);
  res.set("Cache-Control", "no-store");
  res.redirect(url);
}

// optionalAuth sits between the two on purpose: it refreshes the session
// cookie, and a response carrying Set-Cookie must never be publicly cached.
router.get(UPLOAD_WORK_PATH, servePublicWorkFile, optionalAuth, servePrivateWorkFile);

router.get(UPLOAD_PUBLIC_PATH, async (req, res) => {
  const [, kind, relPath] = req.path.match(UPLOAD_PUBLIC_PATH);
  if (DOT_SEGMENT.test(relPath)) return sendFileNotFound(res);
  const cacheControl = UUID.test(relPath)
    ? `public, max-age=${ONE_YEAR}, immutable`
    : `public, max-age=${ONE_DAY}`;
  await sendObject(req, res, `${kind}/${relPath}`, cacheControl);
});

module.exports = router;
