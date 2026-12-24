// Runs one traffic stats sync right now and prints what's stored, to check
// that CF_ZONE_ID and CF_ANALYTICS_TOKEN work:
//   docker compose -f docker-compose.prod.yml exec backend node scripts/sync-traffic.js
const pool = require("../db/pool");
const { syncTraffic, trafficStatus } = require("../utils/trafficStats");

async function main() {
  if (!trafficStatus().configured) {
    console.error("CF_ZONE_ID and CF_ANALYTICS_TOKEN must both be set.");
    process.exitCode = 1;
    return;
  }
  await syncTraffic();
  const { error, botError } = trafficStatus();
  const { rows } = await pool.query(
    `SELECT COUNT(*) AS days, COUNT(bot_requests) AS bot_days,
            to_char(MIN(date), 'YYYY-MM-DD') AS first, to_char(MAX(date), 'YYYY-MM-DD') AS last
     FROM site_traffic_daily`
  );
  const { days, bot_days, first, last } = rows[0];
  console.log(`Totals: ${error ? `FAILED (${error})` : "OK"}`);
  console.log(`Bots:   ${botError ? `FAILED (${botError})` : "OK"}`);
  console.log(`Stored: ${days} days (${first} to ${last}), ${bot_days} with bot data`);
  if (error || botError) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
