import { useState } from "react";
import { useLanguage } from "../../context/LanguageContext";
import { CHART_COLORS } from "../../utils/chartFormat";
import { METRICS } from "../../utils/statsMetrics";
import TimeChart from "../charts/TimeChart";

const MAX_METRICS = 4;
const START = [
  { key: "views", slot: 0 },
  { key: "visitors", slot: 1 },
];

// Any few figures against each other. They're on very different scales, so
// they're either drawn as a share of their own highest point, or each in a
// chart of its own — never on two axes, where the crossings mean nothing.
export default function MetricCompare({ buckets, dates }) {
  const { t } = useLanguage();
  // Each keeps the colour slot it was given for as long as it's selected.
  const [selected, setSelected] = useState(START);
  const [overlay, setOverlay] = useState(true);
  const [hover, setHover] = useState(null);

  const toggle = (key) =>
    setSelected((current) => {
      if (current.some((m) => m.key === key)) return current.length > 1 ? current.filter((m) => m.key !== key) : current;
      if (current.length >= MAX_METRICS) return current;
      const slot = [0, 1, 2, 3].find((n) => !current.some((m) => m.slot === n));
      return [...current, { key, slot }];
    });

  const series = selected.map(({ key, slot }) => ({
    key,
    label: t(`admin.stats.${key}`),
    color: CHART_COLORS[slot],
    values: buckets.map((b) => b[key]),
  }));

  return (
    <>
      <div className="metric-picker" role="group" aria-label={t("admin.compare.pick")}>
        {Object.keys(METRICS).map((key) => {
          const chosen = selected.find((m) => m.key === key);
          return (
            <button
              key={key}
              type="button"
              className="metric-chip"
              aria-pressed={Boolean(chosen)}
              disabled={!chosen && selected.length >= MAX_METRICS}
              onClick={() => toggle(key)}
            >
              {chosen && <span className="chart-key chart-key-bar" style={{ background: CHART_COLORS[chosen.slot] }} />}
              {t(`admin.stats.${key}`)}
            </button>
          );
        })}
      </div>
      <div className="period-group metric-mode" role="group" aria-label={t("admin.compare.mode")}>
        <button type="button" aria-pressed={overlay} onClick={() => setOverlay(true)}>
          {t("admin.compare.overlay")}
        </button>
        <button type="button" aria-pressed={!overlay} onClick={() => setOverlay(false)}>
          {t("admin.compare.separate")}
        </button>
      </div>
      <p className="chart-note">{t(overlay ? "admin.compare.overlayNote" : "admin.compare.separateNote")}</p>

      {overlay ? (
        <TimeChart
          title={t("admin.compare.title")}
          points={buckets}
          dates={dates}
          switchable={false}
          height={280}
          formatAxis={(v) => `${v}%`}
          series={series.map((s) => {
            const highest = Math.max(0, ...s.values.map((v) => v ?? 0));
            return {
              ...s,
              values: s.values.map((v) => (v === null ? null : highest > 0 ? (v / highest) * 100 : 0)),
              display: (i) => METRICS[s.key].format(s.values[i]),
            };
          })}
        />
      ) : (
        series.map((s) => (
          <div key={s.key} className="metric-panel">
            <h3>{s.label}</h3>
            <TimeChart
              title={s.label}
              points={buckets}
              dates={dates}
              series={[s]}
              height={170}
              minAxisWidth={64}
              hover={hover}
              onHover={setHover}
              format={METRICS[s.key].format}
              formatAxis={METRICS[s.key].formatAxis}
              wholeNumbers={METRICS[s.key].wholeNumbers}
            />
          </div>
        ))
      )}
    </>
  );
}
