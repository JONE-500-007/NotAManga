import { useEffect, useState } from "react";
import { api } from "../api/client";
import LineChart from "../components/LineChart";
import ServerLogs from "../components/ServerLogs";
import { useLanguage } from "../context/LanguageContext";

const REFRESH_MS = 60 * 1000;
const RANGES = ["1h", "24h", "7d", "30d", "90d", "1y"];
const AXIS_FORMAT = { "1h": "time", "24h": "time", "90d": "date", "1y": "date" };
const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"];

function formatBytes(bytes) {
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < BYTE_UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${unit === 0 ? Math.round(value) : Number(value.toFixed(1))} ${BYTE_UNITS[unit]}`;
}
const formatRate = (v) => `${formatBytes(v)}/s`;
const formatPercent = (v) => `${Number(v.toFixed(1))}%`;
const orDash = (value, format) => (value === null ? "–" : format(value));

function Meter({ label, value, percent, detail }) {
  return (
    <div className="dashboard-stat-card">
      <span className="dashboard-stat-value">{value}</span>
      <span className="dashboard-stat-label">{label}</span>
      {percent !== undefined && (
        <span className="dashboard-bar-track">
          <span
            className={`dashboard-bar-fill${percent >= 90 ? " server-meter-high" : ""}`}
            style={{ "--bar-fill": `${percent || 0}%` }}
          />
        </span>
      )}
      {detail && <span className="dashboard-rank-meta">{detail}</span>}
    </div>
  );
}

export default function AdminServerPage() {
  const { t } = useLanguage();
  const [range, setRange] = useState("24h");
  const [container, setContainer] = useState("");
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) setRefreshKey((k) => k + 1);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let stale = false;
    api
      .get(`/admin/server/metrics?${new URLSearchParams({ range, container })}`)
      .then((result) => {
        if (stale) return;
        // Kept with the data so the labels always match what's drawn.
        setData({ ...result, range, container });
        setFailed(false);
      })
      .catch(() => {
        if (!stale) setFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [range, container, refreshKey]);

  const current = data?.current;
  const containers = data?.containers || [];
  const line = (key, label, color = "var(--accent)") => ({
    key,
    label: t(label),
    color,
    data: data.series.map((d) => ({ date: d.date, views: d[key] })),
  });
  const charts = data?.series.length
    ? [
        {
          title: "admin.server.cpu",
          series: [line("cpu_percent", "admin.server.average"), line("cpu_peak", "admin.server.peak", "#3987e5")],
          format: formatPercent,
        },
        { title: "admin.server.memory", series: [line("mem_used", "admin.server.memory")], format: formatBytes },
        {
          title: "admin.server.network",
          series: [line("net_rx_rate", "admin.server.received"), line("net_tx_rate", "admin.server.sent", "#3987e5")],
          format: formatRate,
          axis: formatBytes,
        },
        ...(data.container
          ? []
          : [{ title: "admin.server.disk", series: [line("disk_used", "admin.server.disk")], format: formatBytes }]),
      ]
    : [];

  const usage = (used, total) => ({
    value: total > 0 ? formatPercent((used / total) * 100) : "–",
    percent: total > 0 ? (used / total) * 100 : 0,
    detail: `${formatBytes(used)} / ${formatBytes(total)}`,
  });

  return (
    <div className="page admin-dashboard-page">
      <div className="admin-dashboard-header">
        <h1>{t("admin.server.title")}</h1>
      </div>

      {failed && <p className="traffic-error">{t("admin.server.loadError")}</p>}
      {!data && !failed && <p className="page-loading">{t("common.loading")}</p>}
      {data && !data.is_live && (
        <p className="traffic-error">
          {t("admin.server.notRunning")}
          {current && ` (${t("admin.server.lastSample")}: ${new Date(current.recorded_at).toLocaleString()})`}
        </p>
      )}

      {current && (
        <div className="dashboard-stat-grid">
          <Meter
            label={t("admin.server.cpu")}
            value={orDash(current.cpu_percent, formatPercent)}
            percent={current.cpu_percent}
            detail={`${t("admin.server.load")} ${current.load1.toFixed(2)}`}
          />
          <Meter label={t("admin.server.memory")} {...usage(current.mem_used, current.mem_total)} />
          <Meter label={t("admin.server.disk")} {...usage(current.disk_used, current.disk_total)} />
          {current.swap_total > 0 && <Meter label={t("admin.server.swap")} {...usage(current.swap_used, current.swap_total)} />}
          <Meter label={t("admin.server.received")} value={orDash(current.net_rx_rate, formatRate)} />
          <Meter label={t("admin.server.sent")} value={orDash(current.net_tx_rate, formatRate)} />
          <Meter label={t("admin.server.database")} value={formatBytes(data.database_size)} />
        </div>
      )}

      {containers.length > 0 && (
        <section className="dashboard-section traffic-section">
          <h2>{t("admin.server.containers")}</h2>
          <div className="line-chart-table-wrap">
            <table className="dashboard-table">
              <thead>
                <tr>
                  <th>{t("admin.server.container")}</th>
                  <th>{t("admin.server.state")}</th>
                  <th>{t("admin.server.cpu")}</th>
                  <th>{t("admin.server.memory")}</th>
                  <th>{t("admin.server.received")}</th>
                  <th>{t("admin.server.sent")}</th>
                </tr>
              </thead>
              <tbody>
                {containers.map((c) => (
                  <tr key={c.name}>
                    <td>{c.name}</td>
                    <td className={c.state === "running" ? "" : "server-state-down"}>{c.state}</td>
                    <td>{orDash(c.cpu_percent, formatPercent)}</td>
                    <td>{orDash(c.mem_used, formatBytes)}</td>
                    <td>{orDash(c.net_rx_rate, formatRate)}</td>
                    <td>{orDash(c.net_tx_rate, formatRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {data && (
        <section className="dashboard-section traffic-section">
          <div className="dashboard-trend-header">
            <h2>{t("admin.server.history")}</h2>
            <div className="dashboard-trend-controls">
              <select
                className="dashboard-range-select"
                aria-label={t("admin.server.container")}
                value={container}
                onChange={(e) => setContainer(e.target.value)}
              >
                <option value="">{t("admin.server.wholeServer")}</option>
                {containers.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <div className="settings-toggle-group dashboard-granularity-toggle">
                {RANGES.map((r) => (
                  <button key={r} type="button" className={range === r ? "active" : ""} onClick={() => setRange(r)}>
                    {t(`admin.server.range.${r}`)}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {charts.length === 0 && <p className="empty-state">{t("admin.dashboard.noData")}</p>}
          <div className="traffic-charts">
            {charts.map(({ title, series, format, axis }) => (
              <div key={title}>
                <h3>{t(title)}</h3>
                <LineChart
                  series={series}
                  granularity={AXIS_FORMAT[data.range] || "datetime"}
                  formatValue={format}
                  formatAxis={axis || format}
                  axisWidth={56}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      <ServerLogs sources={containers.map((c) => c.name)} refreshKey={refreshKey} />
    </div>
  );
}
