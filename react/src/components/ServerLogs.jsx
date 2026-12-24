import { useEffect, useState } from "react";
import { api } from "../api/client";
import { useLanguage } from "../context/LanguageContext";

const LEVELS = ["error", "warning", "info", "event"];
const SEARCH_DELAY_MS = 300;

export default function ServerLogs({ sources, refreshKey }) {
  const { t, lang } = useLanguage();
  const [level, setLevel] = useState("");
  const [source, setSource] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(null);
  const [older, setOlder] = useState([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search);
      setOlder([]);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const filters = new URLSearchParams({ level, source, q: query }).toString();
  const browsingOlder = older.length > 0;

  // Refreshing while older pages are open would leave a hole between the
  // newest page and those, so it waits until they're closed again.
  useEffect(() => {
    if (browsingOlder) return undefined;
    let stale = false;
    api
      .get(`/admin/server/logs?${filters}`)
      .then((data) => {
        if (stale) return;
        setPage({ ...data, filters });
        setFailed(false);
      })
      .catch(() => {
        if (!stale) setFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [filters, refreshKey, browsingOlder]);

  const logs = page ? [...page.logs, ...older.flatMap((p) => p.logs)] : [];
  const hasMore = browsingOlder ? older[older.length - 1].has_more : page?.has_more;

  const loadOlder = () => {
    api
      .get(`/admin/server/logs?${filters}&before=${logs[logs.length - 1].id}`)
      // Dropped if the filters changed while it was loading.
      .then((data) => page.filters === filters && setOlder((pages) => [...pages, data]))
      .catch(() => setFailed(true));
  };

  const changeFilter = (setter) => (e) => {
    setter(e.target.value);
    setOlder([]);
  };

  return (
    <section className="dashboard-section traffic-section">
      <div className="dashboard-trend-header">
        <h2>{t("admin.server.logs")}</h2>
        <div className="dashboard-trend-controls">
          <input
            type="search"
            className="dashboard-range-select"
            placeholder={t("admin.server.searchLogs")}
            aria-label={t("admin.server.searchLogs")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select className="dashboard-range-select" aria-label={t("admin.server.level")} value={level} onChange={changeFilter(setLevel)}>
            <option value="">{t("admin.server.allLevels")}</option>
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {t(`admin.server.level.${l}`)}
              </option>
            ))}
          </select>
          <select className="dashboard-range-select" aria-label={t("admin.server.container")} value={source} onChange={changeFilter(setSource)}>
            <option value="">{t("admin.server.allContainers")}</option>
            {sources.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="traffic-note">{t("admin.server.logsNote")}</p>

      {failed && <p className="traffic-error">{t("admin.server.loadError")}</p>}
      {page && logs.length === 0 && <p className="empty-state">{t("admin.server.noLogs")}</p>}
      {logs.length > 0 && (
        <ul className="server-log-list">
          {logs.map((log) => (
            <li key={log.id} className={`server-log server-log-${log.level}`}>
              <span className="server-log-meta">
                {new Date(log.logged_at).toLocaleString(lang === "th" ? "th-TH" : "en-US")} · {log.source} ·{" "}
                <strong>{t(`admin.server.level.${log.level}`)}</strong>
              </span>
              <pre>{log.message}</pre>
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <button type="button" className="line-chart-table-toggle" onClick={loadOlder}>
          {t("admin.server.loadOlder")}
        </button>
      )}
    </section>
  );
}
