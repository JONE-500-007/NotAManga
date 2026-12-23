const express = require("express");
const pool = require("../db/pool");
const { optionalAuth } = require("../middleware/auth");
const { canViewManga } = require("../utils/mangaVisibility");
const { PUBLIC_USER_COLUMNS } = require("../utils/userColumns");
const { MIN_INDEXABLE_TAG_WORKS } = require("../utils/seo");
const { MAX_ID } = require("../utils/validation");

// The public pages that depend on a database row: works, chapters, tags and
// profiles. nginx sends every request for them here (see react/nginx.conf),
// and the answer is the normal React index.html with this page's own title,
// description, canonical and heading written into it — plus a real 404 when
// the row doesn't exist, which a static file can't do.
//
// Crawlers and link-unfurling bots (Discord, Facebook, ...) read that first
// HTML as is; browsers load React from it as usual, which replaces the
// contents of #root. Everyone gets the same response.
//
// Not used by the local dev setup, where Vite serves index.html itself.
const router = express.Router();

const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";
const FRONTEND_INTERNAL_URL = process.env.FRONTEND_INTERNAL_URL || "http://frontend";
const SITE_NAME = "JustSomeManga";
const DEFAULT_IMAGE = `${FRONTEND_URL}/icon_web.png`;

// index.html names its JS/CSS by content hash, so a stale copy would point
// at files the next frontend deploy has removed. Kept only long enough to
// absorb bursts.
const SHELL_TTL_MS = 5000;
let shell = null;
let shellFetchedAt = 0;
let shellRequest = null;

async function fetchShell() {
  const response = await fetch(`${FRONTEND_INTERNAL_URL}/index.html`, { signal: AbortSignal.timeout(2000) });
  if (!response.ok) throw new Error(`index.html returned ${response.status}`);
  shell = await response.text();
  shellFetchedAt = Date.now();
}

async function getShell() {
  if (shell && Date.now() - shellFetchedAt < SHELL_TTL_MS) return shell;
  shellRequest ??= fetchShell().finally(() => {
    shellRequest = null;
  });
  await shellRequest;
  return shell;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Titles/descriptions are authored as markdown (+ the occasional raw color
// <span>, see EditMangaPage's color tool) for on-site rendering. A meta tag
// is plain text, so this strips both down to just the words a reader would
// see — not a full markdown parser, just enough for a clean preview card.
function stripFormatting(text) {
  if (!text) return "";
  return text
    .replace(/<[^>]+>/g, "")
    .replace(/[*_`#>~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function truncate(text, max) {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

// The tags index.html ships for the homepage, which this page's own replace.
const HOMEPAGE_META =
  /\s*(?:<title>[^<]*<\/title>|<meta\s+(?:name="(?:description|robots|twitter:[^"]*)"|property="og:[^"]*")[^>]*>|<link\s+rel="canonical"[^>]*>)/g;

// cardStyle controls the embed's layout, not just its content: Discord
// mirrors the Twitter Card spec here — "summary_large_image" is the big
// image-below-text card (manga/chapter covers, where the image IS the
// content worth showing large), "summary" is the compact card with a small
// square thumbnail beside the text (profile avatars, à la Steam profiles —
// the avatar is just an identifier, not the point of the share).
function renderPage(html, page) {
  const title = escapeHtml(page.title);
  const description = escapeHtml(page.description);
  const url = escapeHtml(`${FRONTEND_URL}${page.path}`);
  const image = escapeHtml(page.image ? `${FRONTEND_URL}${page.image}` : DEFAULT_IMAGE);

  const head = [
    `<title>${title} - ${SITE_NAME}</title>`,
    `<meta name="description" content="${description}" />`,
    page.noindex ? `<meta name="robots" content="noindex, follow" />` : `<link rel="canonical" href="${url}" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:type" content="${page.type || "website"}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${image}" />`,
    `<meta name="twitter:card" content="${page.image ? page.cardStyle || "summary_large_image" : "summary"}" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    `<meta name="twitter:image" content="${image}" />`,
  ].join("\n    ");

  const links = (page.links || [])
    .map((l) => `<li><a href="${escapeHtml(l.href)}">${escapeHtml(l.text)}</a></li>`)
    .join("");
  const body = `<div class="page"><h1>${escapeHtml(page.heading)}</h1><p>${description}</p>${
    links ? `<ul>${links}</ul>` : ""
  }</div>`;

  // Function replacers: a "$&" in someone's title must stay literal text.
  return html
    .replace(HOMEPAGE_META, "")
    .replace("</head>", () => `    ${head}\n  </head>`)
    .replace('<div id="root"></div>', () => `<div id="root">${body}</div>`);
}

async function sendPage(res, status, page) {
  let html;
  try {
    html = await getShell();
  } catch (err) {
    // nginx answers a 503 from here with the plain index.html, so readers
    // still get a working site; only the per-page tags are missing.
    console.error("Could not load index.html from the frontend", err.message);
    return res.status(503).type("text/plain").send("Service unavailable");
  }
  // end() rather than send(): send() adds an ETag and may answer with a
  // bodiless 304, which iOS browsers can turn into a "-1 bytes" download
  // (see the index.html block in react/nginx.conf).
  res.status(status).set({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(renderPage(html, page));
}

function sendNotFound(req, res) {
  return sendPage(res, 404, {
    title: "404",
    heading: "404",
    description: "ไม่พบหน้านี้ / Page not found",
    path: req.path,
    noindex: true,
  });
}

// ids are Postgres integers; anything else can't match a row and would
// otherwise surface as a query error instead of a 404.
function validIds(...ids) {
  return ids.every((id) => /^\d+$/.test(id) && Number(id) <= MAX_ID);
}

// Private works look exactly like missing ones to anyone who can't open them.
async function findVisibleManga(req, mangaId) {
  const mangaResult = await pool.query(
    "SELECT id, title, description, cover_path, is_private, uploader_id FROM manga WHERE id = $1",
    [mangaId]
  );
  const manga = mangaResult.rows[0];
  if (!manga || !manga.is_private) return manga;
  const rolesResult = await pool.query("SELECT role FROM manga_visible_roles WHERE manga_id = $1", [mangaId]);
  return canViewManga(req.user, manga, rolesResult.rows.map((r) => r.role)) ? manga : undefined;
}

router.get("/manga/:mangaId", optionalAuth, async (req, res) => {
  const { mangaId } = req.params;
  const manga = validIds(mangaId) && (await findVisibleManga(req, mangaId));
  if (!manga) return sendNotFound(req, res);

  const title = stripFormatting(manga.title) || SITE_NAME;
  await sendPage(res, 200, {
    title,
    heading: title,
    description: truncate(stripFormatting(manga.description) || `อ่าน ${title} บน ${SITE_NAME}`, 200),
    image: manga.cover_path,
    path: `/manga/${manga.id}`,
    noindex: manga.is_private,
  });
});

router.get("/manga/:mangaId/chapter/:chapterId", optionalAuth, async (req, res) => {
  const { mangaId, chapterId } = req.params;
  const manga = validIds(mangaId, chapterId) && (await findVisibleManga(req, mangaId));
  if (!manga) return sendNotFound(req, res);

  const chapterResult = await pool.query(
    "SELECT id, chapter_number, title FROM chapters WHERE id = $1 AND manga_id = $2",
    [chapterId, mangaId]
  );
  const chapter = chapterResult.rows[0];
  if (!chapter) return sendNotFound(req, res);

  const mangaTitle = stripFormatting(manga.title) || SITE_NAME;
  const chapterTitle = stripFormatting(chapter.title);
  const title = `${mangaTitle} - Ch. ${chapter.chapter_number}${chapterTitle ? `: ${chapterTitle}` : ""}`;
  await sendPage(res, 200, {
    title,
    heading: title,
    // Leads with the chapter so a work's chapters don't all share one description.
    description: truncate(
      `อ่าน ${mangaTitle} ตอนที่ ${chapter.chapter_number}${chapterTitle ? ` ${chapterTitle}` : ""} ${stripFormatting(
        manga.description
      )}`.trim(),
      200
    ),
    image: manga.cover_path,
    path: `/manga/${manga.id}/chapter/${chapter.id}`,
    type: "article",
    noindex: manga.is_private,
  });
});

router.get("/tags/:tagId", async (req, res) => {
  const { tagId } = req.params;
  const tagResult = validIds(tagId) && (await pool.query("SELECT id, name FROM tags WHERE id = $1", [tagId]));
  const tag = tagResult && tagResult.rows[0];
  if (!tag) return sendNotFound(req, res);

  const worksResult = await pool.query(
    `SELECT m.id, m.title FROM manga_tags mt
     JOIN manga m ON m.id = mt.manga_id
     WHERE mt.tag_id = $1 AND m.is_private = false ORDER BY m.created_at DESC`,
    [tagId]
  );
  const works = worksResult.rows.map((m) => ({ href: `/manga/${m.id}`, text: stripFormatting(m.title) }));
  const name = stripFormatting(tag.name);

  await sendPage(res, 200, {
    title: `แท็ก ${name}`,
    heading: `แท็ก: ${name}`,
    description: truncate(
      works.length > 0
        ? `รวมเรื่องแท็ก ${name} ทั้งหมด ${works.length} เรื่อง: ${works.map((w) => w.text).join(", ")}`
        : `ยังไม่มีเรื่องในแท็ก ${name}`,
      200
    ),
    path: `/tags/${tag.id}`,
    links: works,
    noindex: works.length < MIN_INDEXABLE_TAG_WORKS,
  });
});

// Profiles have no privacy toggle (unlike manga) — the same PUBLIC_USER_COLUMNS
// used by GET /api/users/:userId is fine to read straight from here.
router.get("/users/:userId", async (req, res) => {
  const { userId } = req.params;
  const result =
    validIds(userId) && (await pool.query(`SELECT ${PUBLIC_USER_COLUMNS} FROM users WHERE id = $1`, [userId]));
  const user = result && result.rows[0];
  if (!user) return sendNotFound(req, res);

  const name = stripFormatting(user.display_name || user.username) || SITE_NAME;
  await sendPage(res, 200, {
    title: name,
    heading: name,
    description: truncate(stripFormatting(user.bio) || `โปรไฟล์ของ ${name} บน ${SITE_NAME}`, 200),
    image: user.avatar_path,
    path: `/users/${user.id}`,
    type: "profile",
    cardStyle: "summary",
  });
});

module.exports = router;
