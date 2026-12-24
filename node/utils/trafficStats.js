// Copies the site's daily traffic totals from Cloudflare into Postgres
// (site_traffic_daily), because Cloudflare only keeps them for a limited time.
//
// Needs CF_ZONE_ID and CF_ANALYTICS_TOKEN (see .env.example). Without them
// nothing is collected.
//
// Days are UTC, as Cloudflare counts them, and only finished days are stored.
const pool = require("../db/pool");
const { classifyUserAgent } = require("./botDetection");

const ZONE_ID = process.env.CF_ZONE_ID;
const TOKEN = process.env.CF_ANALYTICS_TOKEN;
const API_URL = "https://api.cloudflare.com/client/v4/graphql";

const DAY_MS = 24 * 60 * 60 * 1000;
const SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
// Cloudflare may still adjust a day shortly after it ends, so the newest
// stored days are fetched again on every run.
const REFRESH_DAYS = 2;
// Used when Cloudflare won't say what this zone's limits are.
const FALLBACK_LIMITS = { notOlderThan: 30 * 86400, maxDuration: 30 * 86400, maxPageSize: 1000 };
const MAX_DAYS_PER_QUERY = 90;
const MAX_USER_AGENTS_PER_DAY = 5000;
const MAX_BOT_NAMES_PER_DAY = 50;
const MAX_BOT_FAILURES_IN_A_ROW = 3;

const isConfigured = Boolean(ZONE_ID && TOKEN);
const status = { lastSuccessAt: null, error: null, botError: null };
let running = null;

const toDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (day, n) => toDay(Date.parse(day) + n * DAY_MS);
const later = (a, b) => (a > b ? a : b);

async function queryZone(selection) {
  const response = await fetch(API_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      query: `query ($zone: string) { viewer { zones(filter: { zoneTag: $zone }) { ${selection} } } }`,
      variables: { zone: ZONE_ID },
    }),
    signal: AbortSignal.timeout(30000),
  });
  const body = await response.json().catch(() => null);
  // GraphQL reports a rejected query in the body, whatever the status code.
  if (body?.errors?.length) throw new Error(body.errors.map((e) => e.message).join("; "));
  if (!response.ok) throw new Error(`Cloudflare answered HTTP ${response.status}`);
  const zone = body?.data?.viewer?.zones?.[0];
  if (!zone) throw new Error("Cloudflare returned no zone — check CF_ZONE_ID and the token's access to it");
  return zone;
}

async function fetchLimits(dataset) {
  try {
    const { settings } = await queryZone(`settings { ${dataset} { notOlderThan maxDuration maxPageSize } }`);
    const limits = settings[dataset];
    return {
      notOlderThan: limits.notOlderThan || FALLBACK_LIMITS.notOlderThan,
      maxDuration: limits.maxDuration || FALLBACK_LIMITS.maxDuration,
      maxPageSize: limits.maxPageSize || FALLBACK_LIMITS.maxPageSize,
    };
  } catch (err) {
    console.warn(`Couldn't read Cloudflare's limits for ${dataset}, assuming 30 days (${err.message})`);
    return FALLBACK_LIMITS;
  }
}

// The first day that is still available in full.
const firstFullDay = (limits) => toDay(Date.now() - limits.notOlderThan * 1000 + DAY_MS);

async function syncTotals(yesterday) {
  const limits = await fetchLimits("httpRequests1dGroups");
  const { rows } = await pool.query("SELECT to_char(MAX(date), 'YYYY-MM-DD') AS last FROM site_traffic_daily");
  const available = firstFullDay(limits);
  let from = rows[0]?.last ? later(available, addDays(rows[0].last, -REFRESH_DAYS)) : available;

  const daysPerQuery = Math.max(
    1,
    Math.min(MAX_DAYS_PER_QUERY, Math.floor(limits.maxDuration / 86400), limits.maxPageSize)
  );
  // Oldest first, so a run that fails halfway carries on from there next time.
  while (from <= yesterday) {
    const lastOfChunk = addDays(from, daysPerQuery - 1);
    const to = lastOfChunk < yesterday ? lastOfChunk : yesterday;
    const zone = await queryZone(`
      httpRequests1dGroups(limit: ${daysPerQuery}, orderBy: [date_ASC], filter: { date_geq: "${from}", date_leq: "${to}" }) {
        dimensions { date }
        uniq { uniques }
        sum { requests cachedRequests bytes cachedBytes pageViews threats }
      }`);
    const days = zone.httpRequests1dGroups.map((day) => ({
      date: day.dimensions.date,
      unique_visitors: day.uniq.uniques,
      requests: day.sum.requests,
      cached_requests: day.sum.cachedRequests,
      bytes: day.sum.bytes,
      cached_bytes: day.sum.cachedBytes,
      page_views: day.sum.pageViews,
      threats: day.sum.threats,
    }));
    // Leaves the bot columns alone: those are filled in by syncBots.
    await pool.query(
      `INSERT INTO site_traffic_daily
         (date, unique_visitors, requests, cached_requests, bytes, cached_bytes, page_views, threats)
       SELECT date, unique_visitors, requests, cached_requests, bytes, cached_bytes, page_views, threats
       FROM jsonb_to_recordset($1::jsonb) AS d(
         date DATE, unique_visitors BIGINT, requests BIGINT, cached_requests BIGINT,
         bytes BIGINT, cached_bytes BIGINT, page_views BIGINT, threats BIGINT)
       ON CONFLICT (date) DO UPDATE SET
         unique_visitors = EXCLUDED.unique_visitors,
         requests = EXCLUDED.requests,
         cached_requests = EXCLUDED.cached_requests,
         bytes = EXCLUDED.bytes,
         cached_bytes = EXCLUDED.cached_bytes,
         page_views = EXCLUDED.page_views,
         threats = EXCLUDED.threats,
         updated_at = NOW()`,
      [JSON.stringify(days)]
    );
    from = addDays(to, 1);
  }
}

// Adds up one day's requests per bot, from Cloudflare's per-user-agent counts.
function summarizeBots(agents) {
  const bots = new Map();
  let botRequests = 0;
  for (const { count, dimensions } of agents) {
    const bot = classifyUserAgent(dimensions.userAgent);
    if (!bot) continue;
    botRequests += count;
    const entry = bots.get(bot.name) || { ...bot, requests: 0 };
    entry.requests += count;
    bots.set(bot.name, entry);
  }
  const top = [...bots.values()].sort((a, b) => b.requests - a.requests).slice(0, MAX_BOT_NAMES_PER_DAY);
  return { botRequests, bots: top };
}

async function syncBots(yesterday) {
  const limits = await fetchLimits("httpRequestsAdaptiveGroups");
  const { rows } = await pool.query(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date FROM site_traffic_daily
     WHERE date >= $1::date AND (bot_requests IS NULL OR date >= $2::date)
     ORDER BY date ASC`,
    [firstFullDay(limits), addDays(yesterday, -REFRESH_DAYS)]
  );

  let lastFailure = null;
  let failuresInARow = 0;
  for (const { date } of rows) {
    const filter = `{ datetime_geq: "${date}T00:00:00Z", datetime_lt: "${addDays(date, 1)}T00:00:00Z", requestSource: "eyeball" }`;
    try {
      const zone = await queryZone(`
        total: httpRequestsAdaptiveGroups(limit: 1, filter: ${filter}) { count }
        agents: httpRequestsAdaptiveGroups(limit: ${Math.min(MAX_USER_AGENTS_PER_DAY, limits.maxPageSize)}, orderBy: [count_DESC], filter: ${filter}) {
          count
          dimensions { userAgent }
        }`);
      const { botRequests, bots } = summarizeBots(zone.agents);
      // These counts are sampled, so they don't add up to "requests" exactly.
      // The share of bots has to be worked out against classified_requests.
      await pool.query(
        `UPDATE site_traffic_daily
         SET bot_requests = $2, classified_requests = $3, bots = $4::jsonb, updated_at = NOW()
         WHERE date = $1::date`,
        [date, botRequests, zone.total[0]?.count ?? 0, JSON.stringify(bots)]
      );
      failuresInARow = 0;
    } catch (err) {
      lastFailure = err;
      failuresInARow += 1;
      if (failuresInARow >= MAX_BOT_FAILURES_IN_A_ROW) break;
    }
  }
  if (lastFailure) throw lastFailure;
}

async function runSync() {
  const yesterday = toDay(Date.now() - DAY_MS);
  try {
    await syncTotals(yesterday);
    status.error = null;
    status.lastSuccessAt = new Date().toISOString();
  } catch (err) {
    status.error = err.message;
    console.error(`Traffic stats sync failed: ${err.message}`);
  }
  // Separate from the totals, so losing one never costs the other.
  try {
    await syncBots(yesterday);
    status.botError = null;
  } catch (err) {
    status.botError = err.message;
    console.error(`Bot stats sync failed: ${err.message}`);
  }
}

// Never rejects; the outcome is in trafficStatus().
function syncTraffic() {
  if (!isConfigured) return Promise.resolve();
  running ||= runSync().finally(() => {
    running = null;
  });
  return running;
}

function startTrafficSync() {
  if (!isConfigured) return;
  syncTraffic();
  setInterval(syncTraffic, SYNC_INTERVAL_MS).unref();
}

const trafficStatus = () => ({ configured: isConfigured, ...status });

module.exports = { startTrafficSync, syncTraffic, trafficStatus };
