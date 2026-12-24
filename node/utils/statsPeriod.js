// The date range behind every admin chart: reading it from the query string
// and grouping daily rows into days, weeks or months.
//
// Days are UTC throughout, because that's how Cloudflare counts them and the
// site's own numbers are drawn next to Cloudflare's.
const DAY_MS = 24 * 60 * 60 * 1000;
const UNITS = ["day", "week", "month"];
const DEFAULT_DAYS = 30;
const MAX_DAYS = 3660;
// More points than this can't be told apart on screen.
const MAX_BUCKETS = 400;

const toDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (day, n) => toDay(Date.parse(day) + n * DAY_MS);
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;

function isDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const ms = Date.parse(value);
  // 2026-02-31 either fails to parse or rolls over into March.
  return !Number.isNaN(ms) && toDay(ms) === value;
}

function bucketStart(day, unit) {
  if (unit === "month") return `${day.slice(0, 7)}-01`;
  if (unit === "week") return addDays(day, -((new Date(day).getUTCDay() + 6) % 7)); // Monday
  return day;
}

function bucketEnd(start, unit) {
  if (unit === "month") {
    const date = new Date(start);
    return toDay(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  }
  return unit === "week" ? addDays(start, 6) : start;
}

// Returns { error } or { from, to, unit, days, previousFrom, previousTo }.
// Without dates it's the last 30 finished days. `earliest` is the first day
// there's any data for, used by ?from=all.
function parsePeriod(query, earliest, now = Date.now()) {
  const today = toDay(now);
  const to = query.to === undefined ? addDays(today, -1) : query.to;
  let from = query.from === undefined ? isDay(to) && addDays(to, 1 - DEFAULT_DAYS) : query.from;
  if (from === "all") from = earliest && earliest < to ? earliest : to;
  if (!isDay(from) || !isDay(to)) return { error: "Dates must be real days written as YYYY-MM-DD" };
  if (from > to) return { error: "The start date is after the end date" };
  if (to > today) return { error: "The end date is in the future" };
  const days = daysBetween(from, to);
  if (days > MAX_DAYS) return { error: `The range can't be longer than ${MAX_DAYS} days` };

  let unit = UNITS.includes(query.unit) ? query.unit : "day";
  if (unit === "day" && days > MAX_BUCKETS) unit = "week";
  if (unit === "week" && days / 7 > MAX_BUCKETS) unit = "month";
  return { from, to, unit, days, today, previousFrom: addDays(from, -days), previousTo: addDays(from, -1) };
}

// Every bucket touching the period, trimmed to it. `partial` marks one that
// holds less than its full week or month (or a day that isn't over), which
// would otherwise look like a sudden drop.
function listBuckets({ from, to, unit, today }) {
  const buckets = [];
  for (let start = bucketStart(from, unit); start <= to; start = addDays(bucketEnd(start, unit), 1)) {
    const end = bucketEnd(start, unit);
    buckets.push({
      date: start < from ? from : start,
      end: end > to ? to : end,
      partial: start < from || end > to || end >= today,
    });
  }
  return buckets;
}

// Adds up daily rows ({ day, ...numbers }) between two days, inclusive.
// `days` in the result is how many rows there were.
function sumDays(rows, from, to, keys) {
  const sum = { days: 0 };
  for (const key of keys) sum[key] = 0;
  for (const row of rows) {
    if (row.day < from || row.day > to) continue;
    sum.days += 1;
    for (const key of keys) sum[key] += Number(row[key] || 0);
  }
  return sum;
}

// Where a day falls in the period before.
const onePeriodBack = (day, period) => addDays(day, -period.days);

module.exports = { parsePeriod, listBuckets, sumDays, onePeriodBack };
