import { formatBytes, formatCompact, formatNumber, formatPercent } from "./chartFormat";

const count = { format: formatNumber, formatAxis: formatCompact, wholeNumbers: true };
const bytes = { format: formatBytes, formatAxis: formatBytes };
const percent = { format: formatPercent, formatAxis: formatPercent, points: true };

// Every figure /admin/stats/overview returns per bucket. Labels are the
// translation keys "admin.stats.<key>".
export const METRICS = {
  views: { ...count, moreIsBetter: true },
  views_manga: { ...count, moreIsBetter: true },
  views_novel: { ...count, moreIsBetter: true },
  views_people: { ...count, moreIsBetter: true },
  views_bots: count,
  views_unknown: count,
  visitors: { ...count, moreIsBetter: true },
  page_views: { ...count, moreIsBetter: true },
  requests: count,
  requests_cached: count,
  requests_uncached: count,
  requests_human: count,
  requests_bot: count,
  bot_percent: percent,
  bytes,
  bytes_cached: bytes,
  bytes_uncached: bytes,
  cached_percent: { ...percent, moreIsBetter: true },
  threats: count,
  signups: { ...count, moreIsBetter: true },
  chapters: { ...count, moreIsBetter: true },
};
