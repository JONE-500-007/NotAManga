const express = require("express");
const pool = require("../db/pool");
const { requireAuth, requireRole } = require("../middleware/auth");

const router = express.Router();
const adminOnly = [requireAuth, requireRole("admin")];

// Everything here is collected by monitor.js.
const RANGES = {
  "1h": { span: "1 hour", bucket: "1 minute" },
  "24h": { span: "24 hours", bucket: "10 minutes" },
  "7d": { span: "7 days", bucket: "1 hour" },
  "30d": { span: "30 days", bucket: "6 hours" },
  "90d": { span: "90 days", bucket: "1 day" },
  "1y": { span: "365 days", bucket: "1 day" },
};
// Samples come once a minute; a few missing means the monitor has stopped.
const LIVE_WITHIN_MS = 3 * 60 * 1000;
const LOG_LEVELS = ["error", "warning", "info", "event"];
const LOG_PAGE_SIZE = 100;

// Postgres hands BIGINT and NUMERIC over as strings.
const toNumbers = (row, keys) => {
  const out = { ...row };
  for (const key of keys) out[key] = row[key] === null ? null : Number(row[key]);
  return out;
};

const HOST_NUMBERS = [
  "cpu_percent", "load1", "mem_used", "mem_total", "swap_used", "swap_total", "disk_used", "disk_total", "net_rx_rate", "net_tx_rate",
];
const CONTAINER_NUMBERS = ["cpu_percent", "mem_used", "net_rx_rate", "net_tx_rate"];

// The whole server's history, or one container's with ?container=name.
router.get("/admin/server/metrics", adminOnly, async (req, res) => {
  const { span, bucket } = RANGES[req.query.range] || RANGES["24h"];
  const container = typeof req.query.container === "string" ? req.query.container : "";
  const table = container ? "container_metrics" : "server_metrics";
  const disk = container ? "" : ", AVG(m.disk_used) AS disk_used";
  const numbers = ["cpu_percent", "cpu_peak", "mem_used", "net_rx_rate", "net_tx_rate", ...(container ? [] : ["disk_used"])];

  const [latest, containers, history, database] = await Promise.all([
    pool.query("SELECT * FROM server_metrics ORDER BY recorded_at DESC LIMIT 1"),
    pool.query(
      `SELECT name, state, cpu_percent, mem_used, net_rx_rate, net_tx_rate FROM container_metrics
       WHERE recorded_at = (SELECT MAX(recorded_at) FROM container_metrics) ORDER BY name`
    ),
    pool.query(
      `WITH buckets AS (
         SELECT generate_series(
           date_bin($2::interval, NOW() - $1::interval, TIMESTAMPTZ '2000-01-01 00:00Z'), NOW(), $2::interval
         ) AS bucket
       )
       SELECT b.bucket AS date, AVG(m.cpu_percent) AS cpu_percent, MAX(m.cpu_percent) AS cpu_peak,
              AVG(m.mem_used) AS mem_used, AVG(m.net_rx_rate) AS net_rx_rate, AVG(m.net_tx_rate) AS net_tx_rate ${disk}
       FROM buckets b
       LEFT JOIN ${table} m ON m.recorded_at >= b.bucket AND m.recorded_at < b.bucket + $2::interval
         ${container ? "AND m.name = $3" : ""}
       GROUP BY b.bucket
       ORDER BY b.bucket ASC`,
      container ? [span, bucket, container] : [span, bucket]
    ),
    pool.query("SELECT pg_database_size(current_database()) AS size"),
  ]);

  const series = history.rows.map((row) => toNumbers(row, numbers));
  const hasData = (row) => row.mem_used !== null;
  const first = series.findIndex(hasData);
  // The bucket that has only just begun may not have a sample yet.
  if (first !== -1 && !hasData(series[series.length - 1])) series.pop();

  const current = latest.rows[0] ? toNumbers(latest.rows[0], HOST_NUMBERS) : null;
  res.json({
    is_live: Boolean(current) && Date.now() - new Date(current.recorded_at).getTime() < LIVE_WITHIN_MS,
    current,
    database_size: Number(database.rows[0].size),
    containers: containers.rows.map((row) => toNumbers(row, CONTAINER_NUMBERS)),
    series: first === -1 ? [] : series.slice(first),
  });
});

router.get("/admin/server/logs", adminOnly, async (req, res) => {
  const { level, source, q, before } = req.query;
  const conditions = [];
  const params = [];
  const where = (condition, value) => {
    params.push(value);
    conditions.push(condition.replace("?", `$${params.length}`));
  };
  if (LOG_LEVELS.includes(level)) where("level = ?", level);
  if (typeof source === "string" && source) where("source = ?", source);
  if (typeof q === "string" && q.trim()) where("strpos(lower(message), lower(?)) > 0", q.trim());
  if (Number.isSafeInteger(Number(before)) && Number(before) > 0) where("id < ?", Number(before));

  const { rows } = await pool.query(
    `SELECT id, logged_at, source, level, message FROM server_logs
     ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
     ORDER BY id DESC LIMIT ${LOG_PAGE_SIZE + 1}`,
    params
  );
  res.json({
    logs: rows.slice(0, LOG_PAGE_SIZE).map((row) => ({ ...row, id: Number(row.id) })),
    has_more: rows.length > LOG_PAGE_SIZE,
  });
});

module.exports = router;
