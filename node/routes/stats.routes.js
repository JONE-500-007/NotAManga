const express = require("express");
const pool = require("../db/pool");
const { requireAuth, requireRole } = require("../middleware/auth");
const { trafficStatus } = require("../utils/trafficStats");
const { parsePeriod, listBuckets, sumDays, onePeriodBack } = require("../utils/statsPeriod");

const router = express.Router();
const adminOnly = [requireAuth, requireRole("admin")];

// Midnight UTC at the start of a day given as a parameter. Comparing the raw
// column against this keeps its index usable.
const startOf = (param) => `(${param}::date::timestamp AT TIME ZONE 'UTC')`;
const during = (column, from, to) => `${column} >= ${startOf(from)} AND ${column} < ${startOf(to)} + interval '1 day'`;
const dayOf = (column) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;

// Whose views to count (?audience=). Views from before bots were marked can't
// be placed, so they're only in "all".
const AUDIENCES = { all: "TRUE", people: "is_bot IS FALSE", bots: "is_bot IS TRUE" };
const audienceOf = (query) => (Object.hasOwn(AUDIENCES, query.audience) ? query.audience : "all");

const FILTERED_VIEW_KEYS = ["views", "views_manga", "views_novel"];
// The full split, whatever the audience.
const SPLIT_VIEW_KEYS = ["views_people", "views_bots", "views_unknown"];
const VIEW_KEYS = [...FILTERED_VIEW_KEYS, ...SPLIT_VIEW_KEYS];
const COUNT_SPLIT = `COUNT(*) FILTER (WHERE is_bot IS FALSE) AS views_people,
              COUNT(*) FILTER (WHERE is_bot IS TRUE) AS views_bots,
              COUNT(*) FILTER (WHERE is_bot IS NULL) AS views_unknown`;
const TRAFFIC_KEYS = [
  "unique_visitors", "page_views", "requests", "cached_requests", "bytes", "cached_bytes", "threats", "bot_requests", "classified_requests",
];

const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

async function firstDays() {
  const { rows } = await pool.query(`
    SELECT ${dayOf("(SELECT MIN(viewed_at) FROM view_events)")} AS views,
           ${dayOf("(SELECT MIN(viewed_at) FROM view_events WHERE is_bot IS NOT NULL)")} AS split,
           ${dayOf("(SELECT MIN(created_at) FROM users)")} AS site,
           (SELECT to_char(MIN(date), 'YYYY-MM-DD') FROM site_traffic_daily) AS traffic,
           (SELECT to_char(MAX(date), 'YYYY-MM-DD') FROM site_traffic_daily) AS traffic_last,
           (SELECT to_char(MIN(date), 'YYYY-MM-DD') FROM site_traffic_daily WHERE classified_requests IS NOT NULL) AS bots
  `);
  return rows[0];
}

const countPerDay = (table, from, to) =>
  pool
    .query(`SELECT ${dayOf("created_at")} AS day, COUNT(*) AS count FROM ${table} WHERE ${during("created_at", "$1", "$2")} GROUP BY 1`, [from, to])
    .then((result) => result.rows);

// Everything on the dashboard that follows its date filter.
router.get("/admin/stats/overview", adminOnly, async (req, res) => {
  const first = await firstDays();
  const earliest = [first.views, first.traffic].filter(Boolean).sort()[0];
  const period = parsePeriod(req.query, earliest);
  if (period.error) return res.status(400).json({ error: period.error });
  const { from, to, previousFrom, previousTo, today } = period;
  const audience = audienceOf(req.query);
  const counted = AUDIENCES[audience];

  const [views, signups, chapters, traffic, topManga, topCategories, bots, viewsToday] = await Promise.all([
    pool.query(
      `SELECT ${dayOf("ve.viewed_at")} AS day, COUNT(*) FILTER (WHERE ${counted}) AS views,
              COUNT(*) FILTER (WHERE ${counted} AND m.work_type IS DISTINCT FROM 'novel') AS views_manga,
              COUNT(*) FILTER (WHERE ${counted} AND m.work_type = 'novel') AS views_novel,
              ${COUNT_SPLIT}
       FROM view_events ve JOIN manga m ON m.id = ve.manga_id
       WHERE ${during("ve.viewed_at", "$1", "$2")}
       GROUP BY 1`,
      [previousFrom, to]
    ),
    countPerDay("users", previousFrom, to),
    countPerDay("chapters", previousFrom, to),
    pool.query(
      `SELECT to_char(date, 'YYYY-MM-DD') AS day, ${TRAFFIC_KEYS.join(", ")}
       FROM site_traffic_daily WHERE date BETWEEN $1::date AND $2::date`,
      [previousFrom, to]
    ),
    pool.query(
      `SELECT m.id, m.title, m.work_type, m.cover_path, u.username AS uploader_username, v.views
       FROM (SELECT manga_id, COUNT(*) AS views FROM view_events WHERE ${during("viewed_at", "$1", "$2")} AND ${counted} GROUP BY manga_id) v
       JOIN manga m ON m.id = v.manga_id
       JOIN users u ON u.id = m.uploader_id
       ORDER BY v.views DESC, m.id LIMIT 10`,
      [from, to]
    ),
    pool.query(
      `SELECT c.id, c.title, COUNT(*) AS views
       FROM view_events ve
       JOIN category_manga cm ON cm.manga_id = ve.manga_id
       JOIN categories c ON c.id = cm.category_id
       WHERE ${during("ve.viewed_at", "$1", "$2")} AND ${counted}
       GROUP BY c.id, c.title ORDER BY views DESC, c.id LIMIT 8`,
      [from, to]
    ),
    pool.query(
      `SELECT b.name, b.category, SUM(b.requests) AS requests
       FROM site_traffic_daily d, jsonb_to_recordset(d.bots) AS b(name TEXT, category TEXT, requests BIGINT)
       WHERE d.date BETWEEN $1::date AND $2::date
       GROUP BY b.name, b.category ORDER BY SUM(b.requests) DESC, b.name`,
      [from, to]
    ),
    pool.query(`SELECT COUNT(*) AS count FROM view_events WHERE ${during("viewed_at", "$1", "$1")} AND ${counted}`, [today]),
  ]);

  const firstCounted = audience === "all" ? first.views : first.split;
  const summarize = (start, end) => {
    const v = sumDays(views.rows, start, end, VIEW_KEYS);
    const c = sumDays(traffic.rows, start, end, TRAFFIC_KEYS);
    // Bot counts reach back less far than the rest, so they have their own days.
    const classifiedDays = traffic.rows.filter((r) => r.classified_requests !== null && r.day >= start && r.day <= end).length;
    const ifTraffic = (value) => (c.days > 0 ? value : null);
    const ifClassified = (value) => (classifiedDays > 0 ? value : null);
    // Before counting began there's no figure, which isn't the same as zero.
    const since = (firstDay, value) => (firstDay && end >= firstDay ? value : null);
    const ifCounting = (value) => since(firstCounted, value);
    return {
      views: ifCounting(v.views),
      views_manga: ifCounting(v.views_manga),
      views_novel: ifCounting(v.views_novel),
      views_people: since(first.split, v.views_people),
      views_bots: since(first.split, v.views_bots),
      views_unknown: since(first.views, v.views_unknown),
      signups: sumDays(signups.map((r) => ({ day: r.day, n: r.count })), start, end, ["n"]).n,
      chapters: sumDays(chapters.map((r) => ({ day: r.day, n: r.count })), start, end, ["n"]).n,
      // The same person on two days counts twice, so this can't be added up:
      // anything longer than a day shows its average day.
      visitors: ifTraffic(Math.round(c.unique_visitors / c.days)),
      page_views: ifTraffic(c.page_views),
      requests: ifTraffic(c.requests),
      requests_cached: ifTraffic(c.cached_requests),
      requests_uncached: ifTraffic(c.requests - c.cached_requests),
      bytes: ifTraffic(c.bytes),
      bytes_cached: ifTraffic(c.cached_bytes),
      bytes_uncached: ifTraffic(c.bytes - c.cached_bytes),
      // By data, like "Percent Cached" on Cloudflare.
      cached_percent: ifTraffic(percent(c.cached_bytes, c.bytes)),
      threats: ifTraffic(c.threats),
      requests_bot: ifClassified(c.bot_requests),
      requests_human: ifClassified(c.classified_requests - c.bot_requests),
      bot_percent: ifClassified(percent(c.bot_requests, c.classified_requests)),
    };
  };

  // A comparison is only fair if the earlier period was recorded in full, so
  // figures that weren't are left out of it.
  const covered = (start) => Boolean(start) && start <= previousFrom;
  const summarizeEarlier = (start, end) => {
    const earlier = summarize(start, end);
    for (const key of Object.keys(earlier)) {
      const source = FILTERED_VIEW_KEYS.includes(key)
        ? firstCounted
        : SPLIT_VIEW_KEYS.includes(key)
          ? first.split
          : ["signups", "chapters"].includes(key)
            ? first.site
            : ["requests_bot", "requests_human", "bot_percent"].includes(key)
              ? first.bots
              : first.traffic;
      if (!covered(source)) earlier[key] = null;
    }
    return earlier;
  };

  res.json({
    from,
    to,
    unit: period.unit,
    days: period.days,
    audience,
    earliest: earliest || null,
    split_from: first.split,
    previous_from: previousFrom,
    previous_to: previousTo,
    traffic_first: first.traffic,
    traffic_last: first.traffic_last,
    views_today: Number(viewsToday.rows[0].count),
    totals: summarize(from, to),
    previous: summarizeEarlier(previousFrom, previousTo),
    buckets: listBuckets(period).map((b) => ({
      ...b,
      ...summarize(b.date, b.end),
      previous: summarizeEarlier(onePeriodBack(b.date, period), onePeriodBack(b.end, period)),
    })),
    top_manga: topManga.rows.map((m) => ({ ...m, views: Number(m.views) })),
    top_categories: topCategories.rows.map((c) => ({ ...c, views: Number(c.views) })),
    bots: bots.rows.map((b) => ({ ...b, requests: Number(b.requests) })),
    status: trafficStatus(),
  });
});

router.get("/admin/stats/manga/:mangaId/trend", adminOnly, async (req, res) => {
  const mangaId = Number(req.params.mangaId);
  if (!Number.isInteger(mangaId) || mangaId < 1 || mangaId > 2147483647) return res.status(404).json({ error: "Manga not found" });
  const {
    rows: [first],
  } = await pool.query(
    `SELECT ${dayOf("MIN(viewed_at)")} AS views,
            ${dayOf("(SELECT MIN(viewed_at) FROM view_events WHERE is_bot IS NOT NULL)")} AS split
     FROM view_events WHERE manga_id = $1`,
    [mangaId]
  );
  const period = parsePeriod(req.query, first.views);
  if (period.error) return res.status(400).json({ error: period.error });
  const audience = audienceOf(req.query);

  const { rows } = await pool.query(
    `SELECT ${dayOf("viewed_at")} AS day, COUNT(*) FILTER (WHERE ${AUDIENCES[audience]}) AS views, ${COUNT_SPLIT}
     FROM view_events
     WHERE manga_id = $1 AND ${during("viewed_at", "$2", "$3")} GROUP BY 1`,
    [mangaId, period.previousFrom, period.to]
  );
  const viewsIn = (from, to) => sumDays(rows, from, to, ["views", ...SPLIT_VIEW_KEYS]);
  // Its first view, or for one audience also the day bots were first marked.
  const firstCounted = audience === "all" || !first.split || !first.views ? first.views : [first.views, first.split].sort()[1];
  const since = (firstDay, day, value) => (firstDay && day >= firstDay ? value : null);
  const total = viewsIn(period.from, period.to);
  const hasPrevious = Boolean(firstCounted) && firstCounted <= period.previousFrom;
  res.json({
    from: period.from,
    to: period.to,
    unit: period.unit,
    audience,
    earliest: first.views,
    split_from: first.split,
    total: total.views,
    total_people: total.views_people,
    total_bots: total.views_bots,
    total_unknown: total.views_unknown,
    previous_total: hasPrevious ? viewsIn(period.previousFrom, period.previousTo).views : null,
    buckets: listBuckets(period).map((b) => {
      const v = viewsIn(b.date, b.end);
      return {
        ...b,
        // Nothing to draw before its first view.
        views: since(firstCounted, b.end, v.views),
        views_people: since(first.split, b.end, v.views_people),
        views_bots: since(first.split, b.end, v.views_bots),
        views_unknown: since(first.views, b.end, v.views_unknown),
        previous: hasPrevious ? viewsIn(onePeriodBack(b.date, period), onePeriodBack(b.end, period)).views : null,
      };
    }),
  });
});

module.exports = router;
