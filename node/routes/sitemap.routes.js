const express = require("express");
const pool = require("../db/pool");
const { MIN_INDEXABLE_TAG_WORKS, lastModifiedSql } = require("../utils/seo");

// The complete list of pages worth indexing: public works, all their
// chapters, and tags that have something to show. Private works never appear,
// and a chapter has no draft state of its own, so the work's is_private is the
// only gate there is.
const router = express.Router();

const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";

function escapeXml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function urlEntry({ loc, lastmod, changefreq, priority }) {
  return `  <url>
    <loc>${escapeXml(loc)}</loc>
${lastmod ? `    <lastmod>${lastmod}</lastmod>\n` : ""}    <changefreq>${changefreq}</changefreq>
    <priority>${priority}</priority>
  </url>`;
}

router.get("/sitemap.xml", async (req, res) => {
  const chapterDate = lastModifiedSql("c", "chapters");
  const [mangaResult, chaptersResult, tagsResult] = await Promise.all([
    // A new or edited chapter changes the work's own page too (its chapter list).
    pool.query(
      `SELECT m.id, GREATEST(${lastModifiedSql("m", "manga")}, MAX(${chapterDate})) AS last_modified
       FROM manga m LEFT JOIN chapters c ON c.manga_id = m.id
       WHERE m.is_private = false GROUP BY m.id ORDER BY m.id`
    ),
    pool.query(
      `SELECT c.id, c.manga_id, ${chapterDate} AS last_modified
       FROM chapters c JOIN manga m ON m.id = c.manga_id
       WHERE m.is_private = false ORDER BY c.manga_id, c.chapter_number`
    ),
    pool.query(
      `SELECT mt.tag_id AS id FROM manga_tags mt JOIN manga m ON m.id = mt.manga_id
       WHERE m.is_private = false GROUP BY mt.tag_id HAVING COUNT(*) >= $1 ORDER BY mt.tag_id`,
      [MIN_INDEXABLE_TAG_WORKS]
    ),
  ]);
  const day = (date) => date.toISOString().slice(0, 10);

  const entries = [
    urlEntry({ loc: `${FRONTEND_URL}/`, changefreq: "daily", priority: "1.0" }),
    ...mangaResult.rows.map((m) =>
      urlEntry({
        loc: `${FRONTEND_URL}/manga/${m.id}`,
        lastmod: day(m.last_modified),
        changefreq: "weekly",
        priority: "0.8",
      })
    ),
    ...chaptersResult.rows.map((c) =>
      urlEntry({
        loc: `${FRONTEND_URL}/manga/${c.manga_id}/chapter/${c.id}`,
        lastmod: day(c.last_modified),
        changefreq: "monthly",
        priority: "0.6",
      })
    ),
    ...tagsResult.rows.map((t) =>
      urlEntry({ loc: `${FRONTEND_URL}/tags/${t.id}`, changefreq: "weekly", priority: "0.4" })
    ),
  ];

  res
    .type("application/xml")
    .send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join(
        "\n"
      )}\n</urlset>\n`
    );
});

module.exports = router;
