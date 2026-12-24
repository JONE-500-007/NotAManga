// Number and date formatting shared by the admin charts.

// The validated chart colours, in their fixed order: neighbours stay apart
// for colour-blind readers, so take them from the start and don't shuffle.
export const CHART_COLORS = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"];
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export function formatBytes(bytes) {
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < BYTE_UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${unit === 0 ? Math.round(value) : Number(value.toFixed(1))} ${BYTE_UNITS[unit]}`;
}
export const formatRate = (v) => `${formatBytes(v)}/s`;
export const formatPercent = (v) => `${Number(v.toFixed(1))}%`;
export const formatNumber = (v) => v.toLocaleString("en-US");
export const formatCompact = (v) => (Math.abs(v) >= 10000 ? compact.format(v) : v.toLocaleString("en-US"));

export const localeOf = (lang) => (lang === "th" ? "th-TH" : "en-US");

// Round steps (1, 2, 2.5 or 5 times a power of ten) from zero up to at least
// `max`, about `count` of them.
export function niceTicks(max, count = 4, wholeNumbers = false) {
  if (!(max > 0)) return [0, 1];
  const rough = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  let step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= rough * 0.999);
  if (wholeNumbers) step = Math.max(1, Math.ceil(step));
  const ticks = [];
  for (let i = 0; ; i++) {
    ticks.push(Number((i * step).toPrecision(12)));
    if (i * step >= max * 0.999) return ticks;
  }
}

// Calendar days (YYYY-MM-DD) are UTC days and must not shift with the
// viewer's timezone.
const day = (value, locale, options) => new Date(`${value}T00:00:00Z`).toLocaleDateString(locale, { timeZone: "UTC", ...options });

// How a statistics bucket ({ date, end }) is written on the axis and in full.
export function bucketDates(unit, lang) {
  const locale = localeOf(lang);
  const long = { day: "numeric", month: "short", year: "numeric" };
  return {
    axis: (b) => day(b.date, locale, unit === "month" ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" }),
    full: (b) => {
      if (b.date === b.end) return day(b.date, locale, { weekday: "short", ...long });
      return `${day(b.date, locale, { day: "numeric", month: "short" })} – ${day(b.end, locale, long)}`;
    },
  };
}

export const formatDay = (value, lang) => day(value, localeOf(lang), { day: "numeric", month: "short", year: "numeric" });

// Titles may contain markup, which SVG text, legends and files can't show.
export const plainText = (html) => (html || "").replace(/<[^>]+>/g, "").replace(/\*\*|__|~~/g, "");
