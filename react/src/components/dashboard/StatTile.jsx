import { useLanguage } from "../../context/LanguageContext";

// One headline figure and how it moved since the period before. `points`
// means the figure is itself a percentage, so the change is in points.
// `moreIsBetter` is left out where neither direction is good or bad.
export default function StatTile({ label, value, previous, format, points = false, moreIsBetter, detail }) {
  const { t } = useLanguage();
  let change = null;
  if (value !== null && previous !== null && previous !== undefined) {
    if (points) change = value - previous;
    else if (previous > 0) change = ((value - previous) / previous) * 100;
  }
  const rounded = change === null ? null : Number(change.toFixed(1));
  const tone = moreIsBetter === undefined || !rounded ? "" : rounded > 0 === moreIsBetter ? " stat-change-good" : " stat-change-bad";

  return (
    <div className="dashboard-stat-card stat-tile">
      <span className="dashboard-stat-label">{label}</span>
      <span className="dashboard-stat-value">{value === null ? "–" : format(value)}</span>
      {rounded !== null && (
        <span className={`stat-change${tone}`} title={`${t("admin.stats.previous")}: ${format(previous)}`}>
          {rounded > 0 ? "▲" : rounded < 0 ? "▼" : "="} {Math.abs(rounded).toLocaleString("en-US")}
          {points ? ` ${t("admin.stats.points")}` : "%"}
        </span>
      )}
      {detail && <span className="dashboard-rank-meta">{detail}</span>}
    </div>
  );
}
