import { useEffect, useState } from "react";
import { api } from "../api/client";
import { useLanguage } from "../context/LanguageContext";
import { DEFAULT_RANGE_COUNT } from "../utils/rangePresets";
import GranularityToggle from "./GranularityToggle";
import LineChart from "./LineChart";
import RangeSelect from "./RangeSelect";

const compactNumber = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const formatNumber = (v) => v.toLocaleString();
const formatCompact = (v) => compactNumber.format(v);
const formatPercent = (v) => `${v}%`;

const METRICS = [
  { key: "unique_visitors", label: "admin.traffic.visitors", color: "var(--accent)", format: formatNumber, axis: formatCompact },
  { key: "requests", label: "admin.traffic.requests", color: "var(--accent)", format: formatNumber, axis: formatCompact },
  { key: "cached_percent", label: "admin.traffic.cached", color: "var(--accent)", format: formatPercent, axis: formatPercent },
  { key: "bot_percent", label: "admin.traffic.bots", color: "#d95926", format: formatPercent, axis: formatPercent },
];

// Whole-site traffic copied from Cloudflare once a day (see the backend's
// utils/trafficStats.js), unlike the rest of the dashboard, which is counted
// by the site itself.
export default function SiteTraffic() {
  const { t } = useLanguage();
  const [granularity, setGranularity] = useState("day");
  const [rangeCount, setRangeCount] = useState(DEFAULT_RANGE_COUNT.day);
  const [traffic, setTraffic] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let stale = false;
    api
      .get(`/admin/stats/traffic?unit=${granularity}&count=${rangeCount}`)
      .then((data) => {
        if (stale) return;
        // Kept with the data so the axis labels always match what's drawn.
        setTraffic({ ...data, granularity });
        setLoadFailed(false);
      })
      .catch(() => {
        if (!stale) setLoadFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [granularity, rangeCount]);

  const handleGranularityChange = (unit) => {
    setGranularity(unit);
    setRangeCount(DEFAULT_RANGE_COUNT[unit]);
  };

  const status = traffic?.status;
  const hasData = traffic?.series.length > 0;
  const maxBotRequests = Math.max(1, ...(traffic?.top_bots.map((b) => b.requests) || []));

  return (
    <section className="dashboard-section traffic-section">
      <div className="dashboard-trend-header">
        <h2>{t("admin.traffic.title")}</h2>
        <div className="dashboard-trend-controls">
          <RangeSelect unit={granularity} count={rangeCount} onChange={setRangeCount} />
          <GranularityToggle value={granularity} onChange={handleGranularityChange} />
        </div>
      </div>

      {loadFailed && <p className="traffic-error">{t("admin.traffic.loadError")}</p>}
      {status?.error && (
        <p className="traffic-error">
          {t("admin.traffic.syncError")}: {status.error}
        </p>
      )}
      {status?.botError && (
        <p className="traffic-error">
          {t("admin.traffic.botError")}: {status.botError}
        </p>
      )}
      {status && !status.configured && <p className="traffic-note">{t("admin.traffic.notConfigured")}</p>}
      {!traffic && !loadFailed && <p className="empty-state">{t("common.loading")}</p>}
      {status?.configured && !status.error && !hasData && <p className="empty-state">{t("admin.traffic.waiting")}</p>}

      {hasData && (
        <>
          <p className="traffic-note">{t("admin.traffic.note")}</p>
          <div className="dashboard-stat-grid">
            {METRICS.map(({ key, label, format }) => (
              <div key={key} className="dashboard-stat-card">
                <span className="dashboard-stat-value">
                  {traffic.summary[key] === null ? "–" : format(traffic.summary[key])}
                </span>
                <span className="dashboard-stat-label">{t(label)}</span>
              </div>
            ))}
          </div>

          <div className="traffic-charts">
            {METRICS.map(({ key, label, color, format, axis }) => (
              <div key={key}>
                <h3>{t(label)}</h3>
                {traffic.series.some((d) => d[key] !== null) ? (
                  <LineChart
                    series={[{ key, label: t(label), color, data: traffic.series.map((d) => ({ date: d.date, views: d[key] })) }]}
                    granularity={traffic.granularity}
                    formatValue={format}
                    formatAxis={axis}
                  />
                ) : (
                  <p className="empty-state">{t("admin.dashboard.noData")}</p>
                )}
              </div>
            ))}

            {traffic.top_bots.length > 0 && (
              <div>
                <h3>{t("admin.traffic.topBots")}</h3>
                <ol className="dashboard-rank-list">
                  {traffic.top_bots.map((bot) => (
                    <li key={`${bot.category}:${bot.name}`} className="dashboard-rank-row dashboard-rank-row-static">
                      <span className="dashboard-rank-info">
                        <span>{bot.name}</span>
                        <span className="dashboard-rank-meta">{t(`admin.traffic.category.${bot.category}`)}</span>
                        <span className="dashboard-bar-track">
                          <span
                            className="dashboard-bar-fill"
                            style={{ "--bar-fill": `${(bot.requests / maxBotRequests) * 100}%` }}
                          />
                        </span>
                      </span>
                      <span className="dashboard-rank-value">{bot.requests.toLocaleString()}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
