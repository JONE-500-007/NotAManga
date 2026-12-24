import { useId, useState } from "react";
import { useLanguage } from "../../context/LanguageContext";
import { useElementWidth } from "../../hooks/useElementWidth";
import { formatCompact, formatNumber, niceTicks } from "../../utils/chartFormat";

const TOP = 12;
const BOTTOM = 28;
const RIGHT = 12;
const MAX_BAR_WIDTH = 24;
const CHAR_WIDTH = 6.6; // of the 11px axis text
const MIN_LABEL_GAP = 18;

// A column with a rounded top and a square foot.
function columnPath(x, y, width, height, rounded) {
  const r = rounded ? Math.min(4, width / 2, height) : 0;
  return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

// Lines or columns over time, drawn at the container's real size.
//
// points:  [{ partial? }] — one per position; `dates.axis(point)` and
//          `dates.full(point)` name them. `partial` marks a period that isn't
//          complete, which is drawn hollow so it doesn't read as a drop.
// series:  [{ key, label, color, values, display?, reference? }] — a null
//          value is a gap. `display(i)` overrides the text of a value.
//          `reference` is drawn as a dashed grey line to compare against.
// stacked: the series are parts of one total.
// hover / onHover: pass both to share the crosshair between charts, with the
//          same `minAxisWidth` so that it lines up.
export default function TimeChart({
  points,
  series,
  dates,
  defaultKind = "line",
  switchable = true,
  stacked = false,
  format = formatNumber,
  formatAxis = formatCompact,
  wholeNumbers = false,
  height = 240,
  minAxisWidth = 0,
  title,
  hover: sharedHover,
  onHover,
}) {
  const { t } = useLanguage();
  const [ref, width] = useElementWidth();
  const [kind, setKind] = useState(defaultKind);
  const [hidden, setHidden] = useState([]);
  const [showTable, setShowTable] = useState(false);
  const [ownHover, setOwnHover] = useState(null);
  const hintId = useId();

  const n = points.length;
  const setHover = onHover || setOwnHover;
  const requestedHover = onHover ? sharedHover : ownHover;
  const hover = requestedHover !== null && requestedHover !== undefined && requestedHover < n ? requestedHover : null;

  const visible = series.filter((s) => !hidden.includes(s.key));
  const main = visible.filter((s) => !s.reference);
  const references = visible.filter((s) => s.reference);
  const asBars = kind === "bar";
  const stack = stacked && asBars;

  if (n === 0 || series.every((s) => s.values.every((v) => v === null))) {
    return <p className="empty-state">{t("admin.dashboard.noData")}</p>;
  }

  const totalAt = (i) => main.reduce((sum, s) => sum + (s.values[i] ?? 0), 0);
  const highest = Math.max(
    0,
    ...(stack ? points.map((_, i) => totalAt(i)) : main.flatMap((s) => s.values.map((v) => v ?? 0))),
    ...references.flatMap((s) => s.values.map((v) => v ?? 0))
  );
  const ticks = niceTicks(highest, 4, wholeNumbers);
  const top = ticks[ticks.length - 1];
  const left = Math.max(minAxisWidth, Math.ceil(Math.max(...ticks.map((v) => String(formatAxis(v)).length)) * CHAR_WIDTH) + 14);
  const plotWidth = Math.max(0, width - left - RIGHT);
  const plotHeight = height - TOP - BOTTOM;
  const band = plotWidth / n;
  const xFor = (i) => left + (i + 0.5) * band;
  const yFor = (v) => TOP + plotHeight * (1 - v / top);

  // As many date labels as fit, counted back from the newest so that one
  // always has its date.
  const labels = points.map((p) => dates.axis(p));
  const labelWidth = Math.max(...labels.map((l) => l.length)) * CHAR_WIDTH;
  const labelEvery = Math.max(1, Math.ceil((labelWidth + MIN_LABEL_GAP) / Math.max(band, 0.1)));
  const clampLabel = (x, text) => {
    const half = (text.length * CHAR_WIDTH) / 2;
    return Math.min(Math.max(x, half), width - half);
  };

  const toggle = (key) =>
    setHidden((current) => {
      if (current.includes(key)) return current.filter((k) => k !== key);
      // Something always stays on screen.
      const isLast = main.length === 1 && main[0].key === key;
      return isLast ? current : [...current, key];
    });

  const valueText = (s, i) => {
    if (s.values[i] === null) return "–";
    return s.display ? s.display(i) : format(s.values[i]);
  };

  const moveHover = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const index = Math.floor((e.clientX - box.left - left) / band);
    setHover(Math.min(Math.max(index, 0), n - 1));
  };
  const handleKey = (e) => {
    const next = { ArrowLeft: (hover ?? n) - 1, ArrowRight: (hover ?? -1) + 1, Home: 0, End: n - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setHover(Math.min(Math.max(next, 0), n - 1));
  };

  const linePath = (values, y) =>
    values
      .map((v, i) => (v === null ? "" : `${i === 0 || values[i - 1] === null ? "M" : "L"}${xFor(i)},${y(v, i)}`))
      .join("");
  const areaPath = (values) => {
    let path = "";
    let start = null;
    values.forEach((v, i) => {
      if (v !== null && start === null) start = i;
      if (start !== null && (v === null || i === n - 1)) {
        const end = v === null ? i - 1 : i;
        const across = values.slice(start, end + 1).map((value, k) => `${xFor(start + k)},${yFor(value)}`);
        if (end > start) path += `M${xFor(start)},${yFor(0)}L${across.join("L")}L${xFor(end)},${yFor(0)}Z`;
        start = null;
      }
    });
    return path;
  };

  const barSlot = Math.min(MAX_BAR_WIDTH * (stack ? 1 : main.length), Math.max(1, band * 0.72));
  const barGap = barSlot / Math.max(1, main.length) > 4 ? 2 : 0;

  const renderBars = (i) => {
    const partial = points[i].partial ? " chart-partial" : "";
    if (!stack) {
      const each = barSlot / main.length;
      return main.map((s, k) => {
        const v = s.values[i];
        if (!v) return null;
        const h = Math.max(1, plotHeight * (v / top));
        const w = Math.max(1, each - (main.length > 1 ? barGap : 0));
        return (
          <path
            key={s.key}
            className={`chart-bar${partial}`}
            d={columnPath(xFor(i) - barSlot / 2 + k * each, TOP + plotHeight - h, w, h, true)}
            fill={s.color}
          />
        );
      });
    }
    const parts = main.filter((s) => s.values[i] > 0);
    let foot = TOP + plotHeight;
    return parts.map((s, k) => {
      const full = plotHeight * (s.values[i] / top);
      const isTop = k === parts.length - 1;
      const h = Math.max(1, full - (isTop ? 0 : 2));
      const y = foot - (isTop ? h : full) + (isTop ? 0 : full - h);
      foot -= full;
      return <path key={s.key} className={`chart-bar${partial}`} d={columnPath(xFor(i) - barSlot / 2, y, barSlot, h, isTop)} fill={s.color} />;
    });
  };

  const renderLine = (s) => (
    <g key={s.key}>
      {main.length === 1 && !s.reference && <path d={areaPath(s.values)} fill={s.color} opacity="0.1" />}
      <path
        d={linePath(s.values, (v) => yFor(v))}
        className={s.reference ? "chart-line chart-line-reference" : "chart-line"}
        style={{ stroke: s.reference ? undefined : s.color }}
      />
      {!s.reference &&
        s.values.map((v, i) => {
          if (v === null) return null;
          const alone = (i === 0 || s.values[i - 1] === null) && (i === n - 1 || s.values[i + 1] === null);
          if (!alone && !points[i].partial) return null;
          return (
            <circle
              key={i}
              cx={xFor(i)}
              cy={yFor(v)}
              r="4"
              className="chart-dot"
              style={points[i].partial ? { fill: "var(--bg)", stroke: s.color } : { fill: s.color }}
            />
          );
        })}
    </g>
  );

  const hasPartial = points.some((p) => p.partial);
  const tooltipOnLeft = hover !== null && xFor(hover) > width / 2;

  return (
    <div className="chart">
      <div className="chart-toolbar">
        {series.length > 1 ? (
          <ul className="chart-legend">
            {series.map((s) => (
              <li key={s.key}>
                <button
                  type="button"
                  className="chart-legend-item"
                  aria-pressed={!hidden.includes(s.key)}
                  title={t("admin.charts.toggleHint")}
                  onClick={() => toggle(s.key)}
                >
                  <span
                    className={s.reference ? "chart-key chart-key-reference" : `chart-key${asBars ? " chart-key-bar" : ""}`}
                    style={s.reference ? undefined : { background: s.color }}
                  />
                  {s.label}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <span />
        )}
        <div className="chart-actions">
          {switchable &&
            !showTable &&
            [
              ["line", "show_chart"],
              ["bar", "bar_chart"],
            ].map(([value, icon]) => (
              <button
                key={value}
                type="button"
                className="chart-action"
                aria-pressed={kind === value}
                aria-label={t(`admin.charts.${value}`)}
                title={t(`admin.charts.${value}`)}
                onClick={() => setKind(value)}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  {icon}
                </span>
              </button>
            ))}
          <button
            type="button"
            className="chart-action"
            aria-pressed={showTable}
            aria-label={t("admin.dashboard.showTable")}
            title={t("admin.dashboard.showTable")}
            onClick={() => setShowTable((v) => !v)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              table_rows
            </span>
          </button>
        </div>
      </div>

      {/* Always mounted, so its width is known when switching back. */}
      <div ref={ref} className="chart-frame">
        {showTable ? (
          <div className="chart-table-wrap" style={{ maxHeight: height }}>
            <table className="dashboard-table">
              <thead>
                <tr>
                  <th>{t("admin.dashboard.date")}</th>
                  {visible.map((s) => (
                    <th key={s.key}>{s.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {points.map((p, i) => (
                  <tr key={i}>
                    <td>
                      {dates.full(p)}
                      {p.partial ? " *" : ""}
                    </td>
                    {visible.map((s) => (
                      <td key={s.key}>{valueText(s, i)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div
            className="chart-plot"
            style={{ height }}
            role="group"
            tabIndex={0}
            aria-label={title}
            aria-describedby={hintId}
            onPointerMove={moveHover}
            onPointerDown={moveHover}
            onPointerLeave={() => setHover(null)}
            onKeyDown={handleKey}
            onBlur={() => setHover(null)}
          >
            <span id={hintId} className="chart-sr-only">
              {t("admin.charts.keyboardHint")}
            </span>
            {width > 0 && (
              <svg width={width} height={height} aria-hidden="true">
                {ticks.map((v) => (
                  <g key={v}>
                    <line x1={left} x2={width - RIGHT} y1={yFor(v)} y2={yFor(v)} className="chart-gridline" />
                    <text x={left - 8} y={yFor(v) + 4} textAnchor="end" className="chart-axis-label">
                      {formatAxis(v)}
                    </text>
                  </g>
                ))}
                {labels.map((text, i) =>
                  (n - 1 - i) % labelEvery === 0 ? (
                    <text key={i} x={clampLabel(xFor(i), text)} y={height - 8} textAnchor="middle" className="chart-axis-label">
                      {text}
                    </text>
                  ) : null
                )}
                {hover !== null &&
                  (asBars ? (
                    <rect x={left + hover * band} y={TOP} width={band} height={plotHeight} className="chart-band" />
                  ) : (
                    <line x1={xFor(hover)} x2={xFor(hover)} y1={TOP} y2={TOP + plotHeight} className="chart-crosshair" />
                  ))}
                {asBars ? points.map((_, i) => <g key={i}>{renderBars(i)}</g>) : main.map(renderLine)}
                {references.map(renderLine)}
                {hover !== null &&
                  !asBars &&
                  main.map((s) =>
                    s.values[hover] === null ? null : (
                      <circle key={s.key} cx={xFor(hover)} cy={yFor(s.values[hover])} r="5" className="chart-dot" style={{ fill: s.color }} />
                    )
                  )}
              </svg>
            )}
            {hover !== null && width > 0 && (
              <div
                className="chart-tooltip"
                role="status"
                style={tooltipOnLeft ? { right: width - xFor(hover) + 12 } : { left: xFor(hover) + 12 }}
              >
                <div className="chart-tooltip-date">{dates.full(points[hover])}</div>
                {visible.map((s) => (
                  <div key={s.key} className="chart-tooltip-row">
                    <span className={`chart-key${s.reference ? " chart-key-reference" : ""}`} style={s.reference ? undefined : { background: s.color }} />
                    <strong>{valueText(s, hover)}</strong>
                    <span>{s.label}</span>
                  </div>
                ))}
                {stacked && main.length > 1 && (
                  <div className="chart-tooltip-row chart-tooltip-total">
                    <strong>{main.every((s) => s.values[hover] === null) ? "–" : format(totalAt(hover))}</strong>
                    <span>{t("admin.charts.total")}</span>
                  </div>
                )}
                {points[hover].partial && <div className="chart-tooltip-note">{t("admin.charts.partial")}</div>}
              </div>
            )}
          </div>
        )}
      </div>
      {hasPartial && <p className="chart-note">{t(showTable ? "admin.charts.partialTable" : "admin.charts.partialNote")}</p>}
    </div>
  );
}
