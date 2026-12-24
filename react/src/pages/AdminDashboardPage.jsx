import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import AdminMangaSearch from "../components/AdminMangaSearch";
import DonutChart from "../components/charts/DonutChart";
import TimeChart from "../components/charts/TimeChart";
import BreakdownToggle from "../components/dashboard/BreakdownToggle";
import MetricCompare from "../components/dashboard/MetricCompare";
import PeriodFilter from "../components/dashboard/PeriodFilter";
import RankList from "../components/dashboard/RankList";
import StatTile from "../components/dashboard/StatTile";
import { useLanguage } from "../context/LanguageContext";
import { usePeriodData } from "../hooks/usePeriodData";
import { CHART_COLORS, bucketDates, formatBytes, formatDay, formatNumber, localeOf, plainText } from "../utils/chartFormat";
import { downloadCsv } from "../utils/downloadCsv";
import { renderInlineMarkdown } from "../utils/renderMarkdown";
import { METRICS } from "../utils/statsMetrics";
import { periodQuery, readPeriod } from "../utils/statsPeriods";

const [BLUE, ORANGE, AQUA, YELLOW] = CHART_COLORS;
const TILES = ["views", "visitors", "requests", "bytes", "cached_percent", "bot_percent", "signups", "chapters"];
const BOT_CATEGORIES = ["ai", "search", "preview", "seo", "monitor", "script", "other"];
const ROLES = ["member", "vvip", "uploader", "admin"];
const TITLES_IN_DONUT = 7;

function Card({ title, note, wide, short, children }) {
  return (
    <section className={`dashboard-card${wide ? " dashboard-card-wide" : ""}${short ? " dashboard-card-short" : ""}`}>
      <h2>{title}</h2>
      {note && <p className="chart-note">{note}</p>}
      {children}
    </section>
  );
}

export default function AdminDashboardPage() {
  const { t, lang } = useLanguage();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [refreshKey, setRefreshKey] = useState(0);
  const [breakdown, setBreakdown] = useState("type");
  const period = readPeriod(params);
  const comparing = params.get("compare") === "1";

  const { data: site, error: siteError } = usePeriodData("/admin/stats", refreshKey);
  const { data, error, loading } = usePeriodData(`/admin/stats/overview?${periodQuery(period)}`, refreshKey);
  const dates = useMemo(() => bucketDates(data?.unit, lang), [data?.unit, lang]);

  const toggleCompare = () => {
    const next = new URLSearchParams(params);
    if (comparing) next.delete("compare");
    else next.set("compare", "1");
    setParams(next, { replace: true });
  };

  const exportCsv = () => {
    const keys = Object.keys(METRICS);
    downloadCsv(`stats_${data.from}_${data.to}_${data.unit}.csv`, [
      [t("admin.period.from"), t("admin.period.to"), ...keys.map((key) => t(`admin.stats.${key}`))],
      ...data.buckets.map((b) => [b.date, b.end, ...keys.map((key) => b[key])]),
    ]);
  };

  const line = (key, color, label = t(`admin.stats.${key}`)) => ({ key, label, color, values: data.buckets.map((b) => b[key]) });
  // The same stretch of the period before, drawn underneath.
  const before = (key) =>
    comparing && data.buckets.some((b) => b.previous[key] !== null)
      ? [{ key: "previous", label: t("admin.stats.previous"), reference: true, values: data.buckets.map((b) => b.previous[key]) }]
      : [];
  const slice = (key, label, value, color) => ({ key, label, value: value ?? 0, color });

  const renderCharts = () => {
    const { buckets, totals, previous } = data;
    // Only worth saying when the chosen dates reach outside it.
    const trafficNote =
      data.traffic_first && (data.traffic_first > data.from || data.traffic_last < data.to)
        ? `${t("admin.traffic.available")} ${formatDay(data.traffic_first, lang)} – ${formatDay(data.traffic_last, lang)}`
        : null;
    // Views from before bots were marked; gone once the period is past those.
    const hasUnknown = totals.views_unknown > 0;
    const audienceNote = data.audience !== "all" && `${t("admin.audience.only")} ${t(`admin.audience.${data.audience}`)}`;
    const splitNote = data.split_from ? `${t("admin.audience.since")} ${formatDay(data.split_from, lang)}` : t("admin.audience.notYet");
    const botsIn = (category) => data.bots.filter((b) => b.category === category).reduce((sum, b) => sum + b.requests, 0);
    const named = data.bots.reduce((sum, b) => sum + b.requests, 0);
    const topTitles = data.top_manga.slice(0, TITLES_IN_DONUT);
    const topViews = topTitles.reduce((sum, m) => sum + m.views, 0);

    return (
      <div className={`dashboard-body${loading ? " dashboard-loading" : ""}`} aria-busy={loading}>
        <div className="dashboard-stat-grid stat-tiles">
          {TILES.map((key) => (
            <StatTile
              key={key}
              label={key === "visitors" ? t("admin.traffic.visitors") : t(`admin.stats.${key}`)}
              value={totals[key]}
              previous={previous[key]}
              format={METRICS[key].format}
              points={METRICS[key].points}
              moreIsBetter={METRICS[key].moreIsBetter}
              detail={key === "views" ? `${t("admin.stats.today")}: ${formatNumber(data.views_today)}` : undefined}
            />
          ))}
        </div>
        <p className="chart-note">
          {t("admin.stats.changeNote")} ({formatDay(data.previous_from, lang)} – {formatDay(data.previous_to, lang)})
        </p>

        {data.audience !== "all" && (
          <p className="chart-note">
            {audienceNote}. {splitNote}
          </p>
        )}

        <div className="dashboard-cards">
          <Card title={t("admin.dashboard.viewsOverTime")} note={breakdown === "audience" ? `${t("admin.audience.splitNote")} ${splitNote}` : null} wide>
            <BreakdownToggle options={["type", "audience"]} value={breakdown} onChange={setBreakdown} />
            <TimeChart
              key={breakdown}
              title={t("admin.dashboard.viewsOverTime")}
              points={buckets}
              dates={dates}
              defaultKind="bar"
              stacked
              wholeNumbers
              height={280}
              series={
                breakdown === "type"
                  ? [line("views_manga", BLUE), line("views_novel", ORANGE), ...before("views")]
                  : [line("views_people", BLUE), line("views_bots", ORANGE), ...(hasUnknown ? [line("views_unknown", AQUA)] : [])]
              }
            />
          </Card>

          <Card title={t("admin.compare.title")} wide>
            <MetricCompare buckets={buckets} dates={dates} />
          </Card>

          <Card title={t("admin.share.workType")}>
            <DonutChart
              totalLabel={t("admin.stats.views")}
              slices={[
                slice("manga", t("admin.dashboard.workType.manga"), totals.views_manga, BLUE),
                slice("novel", t("admin.dashboard.workType.novel"), totals.views_novel, ORANGE),
              ]}
            />
          </Card>
          <Card title={t("admin.share.audience")} note={splitNote}>
            <DonutChart
              totalLabel={t("admin.stats.views")}
              slices={[
                slice("people", t("admin.audience.people"), totals.views_people, BLUE),
                slice("bots", t("admin.audience.bots"), totals.views_bots, ORANGE),
                slice("unknown", t("admin.audience.unknown"), totals.views_unknown, AQUA),
              ]}
            />
          </Card>
          <Card title={t("admin.share.titles")} wide>
            <DonutChart
              totalLabel={t("admin.stats.views")}
              slices={[
                ...topTitles.map((m, i) => slice(m.id, plainText(m.title), m.views, CHART_COLORS[i])),
                slice("other", t("admin.share.other"), totals.views - topViews, CHART_COLORS[TITLES_IN_DONUT]),
              ]}
            />
          </Card>

          <Card title={t("admin.dashboard.topManga")}>
            <RankList
              items={data.top_manga.map((m) => ({
                key: m.id,
                title: m.title,
                meta: `${t(`admin.dashboard.workType.${m.work_type}`)} · ${m.uploader_username}`,
                value: m.views,
                // Keeps the chosen dates when opening a title.
                to: `/admin/dashboard/manga/${m.id}?${params}`,
                cover: m.cover_path || null,
              }))}
            />
          </Card>
          <Card title={t("admin.dashboard.topCategories")} note={t("admin.dashboard.categoriesNote")} short>
            <RankList items={data.top_categories.map((c) => ({ key: c.id, title: c.title, value: c.views }))} />
          </Card>
        </div>

        <h2 className="dashboard-group-title">{t("admin.traffic.title")}</h2>
        <p className="chart-note">
          {t("admin.traffic.note")} {trafficNote}
        </p>
        {data.status.error && (
          <p className="traffic-error">
            {t("admin.traffic.syncError")}: {data.status.error}
          </p>
        )}
        {data.status.botError && (
          <p className="traffic-error">
            {t("admin.traffic.botError")}: {data.status.botError}
          </p>
        )}
        {!data.status.configured && <p className="chart-note">{t("admin.traffic.notConfigured")}</p>}

        <div className="dashboard-cards">
          <Card title={t("admin.stats.visitors")} note={t("admin.traffic.visitorsNote")}>
            <TimeChart title={t("admin.stats.visitors")} points={buckets} dates={dates} wholeNumbers series={[line("visitors", BLUE), ...before("visitors")]} />
          </Card>
          <Card title={t("admin.stats.requests")}>
            <TimeChart
              title={t("admin.stats.requests")}
              points={buckets}
              dates={dates}
              defaultKind="bar"
              stacked
              wholeNumbers
              series={[line("requests_uncached", BLUE), line("requests_cached", ORANGE), ...before("requests")]}
            />
          </Card>
          <Card title={t("admin.traffic.peopleAndBots")}>
            <TimeChart
              title={t("admin.traffic.peopleAndBots")}
              points={buckets}
              dates={dates}
              defaultKind="bar"
              stacked
              wholeNumbers
              series={[line("requests_human", BLUE), line("requests_bot", ORANGE)]}
            />
          </Card>
          <Card title={t("admin.stats.bytes")}>
            <TimeChart
              title={t("admin.stats.bytes")}
              points={buckets}
              dates={dates}
              defaultKind="bar"
              stacked
              format={formatBytes}
              formatAxis={formatBytes}
              series={[line("bytes_uncached", BLUE), line("bytes_cached", ORANGE), ...before("bytes")]}
            />
          </Card>
          <Card title={t("admin.share.bots")}>
            <DonutChart
              totalLabel={t("admin.stats.requests")}
              slices={[
                slice("human", t("admin.stats.requests_human"), totals.requests_human, CHART_COLORS[0]),
                ...BOT_CATEGORIES.map((category, i) =>
                  slice(
                    category,
                    t(`admin.traffic.category.${category}`),
                    // Only the busiest bots of a day are stored by name.
                    botsIn(category) + (category === "other" ? Math.max(0, (totals.requests_bot ?? 0) - named) : 0),
                    CHART_COLORS[i + 1]
                  )
                ),
              ]}
            />
          </Card>
          <Card title={t("admin.traffic.topBots")}>
            <RankList
              items={data.bots.slice(0, 8).map((b) => ({
                key: `${b.category}:${b.name}`,
                title: b.name,
                meta: t(`admin.traffic.category.${b.category}`),
                value: b.requests,
              }))}
            />
          </Card>
        </div>
      </div>
    );
  };

  const renderSite = () => (
    <>
      <h2 className="dashboard-group-title">{t("admin.dashboard.allTime")}</h2>
      <div className="dashboard-stat-grid">
        {[
          ["totalViews", site.total_views],
          ["totalManga", site.total_manga],
          ["totalNovels", site.total_novels],
          ["totalChapters", site.total_chapters],
          ["totalUsers", site.total_users],
          ["totalCategories", site.total_categories],
          ["totalTags", site.total_tags],
          ["totalLists", site.total_lists],
        ].map(([key, value]) => (
          <StatTile key={key} label={t(`admin.dashboard.${key}`)} value={value} format={formatNumber} />
        ))}
      </div>
      <div className="dashboard-cards">
        <Card title={t("admin.dashboard.userRoles")} wide>
          <DonutChart
            totalLabel={t("admin.dashboard.totalUsers")}
            slices={site.role_breakdown.map((r) => {
              const known = ROLES.indexOf(r.role);
              return slice(r.role, t(`role.${r.role}`), r.count, known === -1 ? CHART_COLORS[4] : [BLUE, ORANGE, AQUA, YELLOW][known]);
            })}
          />
        </Card>
        <Card title={t("admin.dashboard.recentUploads")}>
          <ul className="dashboard-activity-list">
            {site.recent_uploads.map((m) => (
              <li key={m.id}>
                <Link to={`/admin/dashboard/manga/${m.id}`} dangerouslySetInnerHTML={{ __html: renderInlineMarkdown(m.title) }} />
                <span className="dashboard-activity-meta">
                  {t(`admin.dashboard.workType.${m.work_type}`)} · {m.uploader_username} · {new Date(m.created_at).toLocaleString(localeOf(lang))}
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title={t("admin.dashboard.recentUsers")}>
          <ul className="dashboard-activity-list">
            {site.recent_users.map((u) => (
              <li key={u.id}>
                <span>{u.display_name || u.username}</span>
                <span className="dashboard-activity-meta">
                  {t(`role.${u.role}`)} · {new Date(u.created_at).toLocaleString(localeOf(lang))}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );

  return (
    <div className="page admin-dashboard-page">
      <div className="admin-dashboard-header">
        <h1>{t("admin.dashboard.title")}</h1>
        <AdminMangaSearch placeholder={t("admin.dashboard.searchPlaceholder")} onSelect={(m) => navigate(`/admin/dashboard/manga/${m.id}?${params}`)} />
      </div>

      <PeriodFilter shown={data} earliest={data?.earliest}>
        <button type="button" className="period-button" aria-pressed={comparing} onClick={toggleCompare}>
          {t("admin.period.comparePrevious")}
        </button>
        <button type="button" className="period-button" onClick={() => setRefreshKey((k) => k + 1)} disabled={loading}>
          {t("admin.period.refresh")}
        </button>
        <button type="button" className="period-button" onClick={exportCsv} disabled={!data}>
          {t("admin.period.export")}
        </button>
      </PeriodFilter>

      {(error || siteError) && (
        <p className="traffic-error" role="alert">
          {t("admin.server.loadError")}: {(error || siteError).message}
        </p>
      )}
      {!data && !error && <p className="page-loading">{t("common.loading")}</p>}
      {data && renderCharts()}
      {site && renderSite()}
    </div>
  );
}
