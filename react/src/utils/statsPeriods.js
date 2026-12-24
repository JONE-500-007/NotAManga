// Date-range presets for the admin statistics pages. Days are UTC, matching
// the backend and Cloudflare. Presets end yesterday, the last finished day,
// so that they compare fairly with the period before.
const DAY_MS = 24 * 60 * 60 * 1000;

export const PRESETS = [
  { key: "7d", days: 7, unit: "day" },
  { key: "30d", days: 30, unit: "day" },
  { key: "90d", days: 90, unit: "day" },
  { key: "1y", days: 365, unit: "month" },
  { key: "all", unit: "month" },
];
export const DEFAULT_PRESET = "30d";
export const UNITS = ["day", "week", "month"];
// Whose views to count. Everyone's unless chosen otherwise.
export const AUDIENCES = ["all", "people", "bots"];

const toDay = (ms) => new Date(ms).toISOString().slice(0, 10);
export const utcToday = () => toDay(Date.now());

const isDay = (value) => /^\d{4}-\d\d-\d\d$/.test(value || "") && !Number.isNaN(Date.parse(value)) && toDay(Date.parse(value)) === value;

function unitForSpan(from, to) {
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  if (days <= 92) return "day";
  return days <= 400 ? "week" : "month";
}

// Reads the filter from the address bar, so a view can be bookmarked and
// survives a reload. Anything unusable falls back to the last 30 days.
export function readPeriod(params) {
  const from = params.get("from");
  const to = params.get("to");
  const custom = isDay(from) && isDay(to) && from <= to && to <= utcToday();
  const preset = PRESETS.find((p) => p.key === params.get("range")) || PRESETS.find((p) => p.key === DEFAULT_PRESET);
  const unit = UNITS.includes(params.get("unit")) ? params.get("unit") : null;
  const audience = AUDIENCES.includes(params.get("audience")) ? params.get("audience") : "all";
  if (custom) return { preset: "custom", from, to, unit: unit || unitForSpan(from, to), audience };
  const yesterday = Date.now() - DAY_MS;
  return {
    preset: preset.key,
    from: preset.days ? toDay(yesterday - (preset.days - 1) * DAY_MS) : "all",
    to: toDay(yesterday),
    unit: unit || preset.unit,
    audience,
  };
}

export const periodQuery = ({ from, to, unit, audience }) => new URLSearchParams({ from, to, unit, audience }).toString();
