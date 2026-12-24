const express = require("express");
const pool = require("../db/pool");
const { requireAuth, requireRole } = require("../middleware/auth");

const router = express.Router();

router.get("/admin/stats/search", requireAuth, requireRole("admin"), async (req, res) => {
  const q = (req.query.q || "").trim();
  if (!q) return res.json([]);

  const result = await pool.query(
    `SELECT id, title, work_type, view_count, cover_path FROM manga
     WHERE title ILIKE $1 ORDER BY view_count DESC LIMIT 20`,
    [`%${q}%`]
  );
  res.json(result.rows.map((m) => ({ ...m, view_count: Number(m.view_count) })));
});

router.get("/admin/stats", requireAuth, requireRole("admin"), async (req, res) => {
  const workTypeCounts = await pool.query("SELECT work_type, COUNT(*) AS count FROM manga GROUP BY work_type");
  let totalManga = 0;
  let totalNovels = 0;
  for (const row of workTypeCounts.rows) {
    if (row.work_type === "novel") totalNovels = Number(row.count);
    else totalManga += Number(row.count);
  }

  const totalsResult = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM users) AS total_users,
      (SELECT COUNT(*) FROM categories) AS total_categories,
      (SELECT COUNT(*) FROM tags) AS total_tags,
      (SELECT COUNT(*) FROM chapters) AS total_chapters,
      (SELECT COUNT(*) FROM manga_lists) AS total_lists,
      (SELECT COALESCE(SUM(view_count), 0) FROM manga) AS total_views
  `);
  const totals = totalsResult.rows[0];

  const recentUploadsResult = await pool.query(
    `SELECT m.id, m.title, m.work_type, m.created_at, u.username AS uploader_username
     FROM manga m JOIN users u ON u.id = m.uploader_id
     ORDER BY m.created_at DESC LIMIT 10`
  );

  const recentUsersResult = await pool.query(
    "SELECT id, username, display_name, role, created_at FROM users ORDER BY created_at DESC LIMIT 10"
  );

  const roleBreakdownResult = await pool.query(
    "SELECT role, COUNT(*) AS count FROM users GROUP BY role ORDER BY count DESC"
  );

  res.json({
    total_manga: totalManga,
    total_novels: totalNovels,
    total_users: Number(totals.total_users),
    total_categories: Number(totals.total_categories),
    total_tags: Number(totals.total_tags),
    total_chapters: Number(totals.total_chapters),
    total_lists: Number(totals.total_lists),
    total_views: Number(totals.total_views),
    recent_uploads: recentUploadsResult.rows,
    recent_users: recentUsersResult.rows,
    role_breakdown: roleBreakdownResult.rows.map((r) => ({ role: r.role, count: Number(r.count) })),
  });
});

router.get("/admin/stats/manga/:mangaId", requireAuth, requireRole("admin"), async (req, res) => {
  const { mangaId } = req.params;

  const mangaResult = await pool.query(
    `SELECT m.id, m.title, m.work_type, m.view_count, m.created_at, m.cover_path,
            u.username AS uploader_username, u.display_name AS uploader_display_name
     FROM manga m JOIN users u ON u.id = m.uploader_id
     WHERE m.id = $1`,
    [mangaId]
  );
  const manga = mangaResult.rows[0];
  if (!manga) return res.status(404).json({ error: "Manga not found" });

  const ratingResult = await pool.query(
    "SELECT COALESCE(AVG(rating), 0) AS average, COUNT(*) AS count FROM manga_ratings WHERE manga_id = $1",
    [mangaId]
  );

  const chaptersResult = await pool.query(
    "SELECT id, chapter_number, volume, title, view_count, created_at FROM chapters WHERE manga_id = $1 ORDER BY chapter_number ASC",
    [mangaId]
  );
  const chapters = chaptersResult.rows.map((c) => ({ ...c, view_count: Number(c.view_count) }));
  const mostViewedChapter = chapters.reduce(
    (top, c) => (!top || c.view_count > top.view_count ? c : top),
    null
  );

  res.json({
    ...manga,
    rating_average: Number(ratingResult.rows[0].average),
    rating_count: Number(ratingResult.rows[0].count),
    chapters,
    most_viewed_chapter: mostViewedChapter,
  });
});

module.exports = router;
