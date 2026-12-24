import { useState } from "react";
import { useLanguage } from "../../context/LanguageContext";
import { formatCompact, formatNumber } from "../../utils/chartFormat";

const SIZE = 168;
const STROKE = 22;
const RADIUS = (SIZE - STROKE) / 2;
const GAP = (2 / (2 * Math.PI * RADIUS)) * 100; // 2px, in percent of the ring

// Shares of a whole. slices: [{ key, label, value, color }]. Clicking a name
// leaves it out, and the rest are worked out again as shares of what's left.
export default function DonutChart({ slices, format = formatNumber, formatTotal = formatCompact, totalLabel }) {
  const { t } = useLanguage();
  const [hidden, setHidden] = useState([]);
  const [active, setActive] = useState(null);

  const shown = slices.filter((s) => s.value > 0);
  if (shown.length === 0) return <p className="empty-state">{t("admin.dashboard.noData")}</p>;

  let visible = shown.filter((s) => !hidden.includes(s.key));
  // The ones left on may have dropped out of the data since.
  if (visible.length === 0) visible = shown;
  const isVisible = (s) => visible.includes(s);
  const total = visible.reduce((sum, s) => sum + s.value, 0);
  const share = (s) => (s.value / total) * 100;
  const shareText = (s) => {
    const p = share(s);
    return p > 0 && p < 0.1 ? "<0.1%" : `${p.toFixed(1)}%`;
  };
  const current = visible.find((s) => s.key === active);

  const toggle = (s) =>
    setHidden(() => {
      const next = visible.filter((v) => v !== s);
      const keep = isVisible(s) ? (next.length > 0 ? next : visible) : [...visible, s];
      return shown.filter((v) => !keep.includes(v)).map((v) => v.key);
    });

  const arcs = visible.map((s, i) => ({
    slice: s,
    start: visible.slice(0, i).reduce((sum, v) => sum + share(v), 0),
    length: visible.length === 1 ? 100 : Math.max(0.4, share(s) - GAP),
  }));

  return (
    <div className="donut">
      <div className="donut-ring">
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
          <g transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}>
            {arcs.map(({ slice, start, length }) => (
              <circle
                key={slice.key}
                cx={SIZE / 2}
                cy={SIZE / 2}
                r={RADIUS}
                pathLength="100"
                className={`donut-arc${current && current !== slice ? " donut-arc-dim" : ""}`}
                stroke={slice.color}
                strokeWidth={STROKE}
                strokeDasharray={length === 100 ? undefined : `${length} ${100 - length}`}
                strokeDashoffset={-start}
                onPointerEnter={() => setActive(slice.key)}
                onPointerLeave={() => setActive(null)}
              />
            ))}
          </g>
        </svg>
        <div className="donut-center">
          <strong>{current ? shareText(current) : formatTotal(total)}</strong>
          <span>{current ? current.label : totalLabel}</span>
        </div>
      </div>
      <ul className="donut-legend">
        {shown.map((s) => (
          <li key={s.key}>
            <button
              type="button"
              className="donut-legend-item"
              aria-pressed={isVisible(s)}
              title={t("admin.charts.toggleHint")}
              onClick={() => toggle(s)}
              onPointerEnter={() => setActive(s.key)}
              onPointerLeave={() => setActive(null)}
              onFocus={() => setActive(s.key)}
              onBlur={() => setActive(null)}
            >
              <span className="chart-key chart-key-bar" style={{ background: s.color }} />
              <span className="donut-legend-label">{s.label}</span>
              <span className="donut-legend-value">{format(s.value)}</span>
              <strong>{isVisible(s) ? shareText(s) : "–"}</strong>
            </button>
          </li>
        ))}
      </ul>
      {visible.length < shown.length && (
        <p className="chart-note">
          {t("admin.charts.shareOfSelected")}{" "}
          <button type="button" className="chart-link" onClick={() => setHidden([])}>
            {t("admin.charts.showAll")}
          </button>
        </p>
      )}
    </div>
  );
}
