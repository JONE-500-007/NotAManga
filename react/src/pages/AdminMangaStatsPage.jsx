import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import AdminMangaSearch from "../components/AdminMangaSearch";
import TimeChart from "../components/charts/TimeChart";
import BreakdownToggle from "../components/dashboard/BreakdownToggle";
import PeriodFilter from "../components/dashboard/PeriodFilter";
import StatTile from "../components/dashboard/StatTile";
import { useLanguage } from "../context/LanguageContext";
import { usePeriodData } from "../hooks/usePeriodData";
import { CHART_COLORS, bucketDates, formatDay, formatNumber, plainText } from "../utils/chartFormat";
import { renderInlineMarkdown } from "../utils/renderMarkdown";
import { periodQuery, readPeriod } from "../utils/statsPeriods";

export default function AdminMangaStatsPage() {
  const { mangaId } = useParams();
  const { t, lang } = useLanguage();
  const [params] = useSearchParams();
  const [data, setData] = useState(null);
  const [notFound, setNotFound] = useState(false);
  const [compareManga, setCompareManga] = useState(null);
  const [chapterQuery, setChapterQuery] = useState("");

  useEffect(() => {
    setData(null);
    setNotFound(false);
    setCompareManga(null);
    setChapterQuery("");
    api
      .get(`/admin/stats/manga/${mangaId}`)
      .then(setData)
      .catch(() => setNotFound(true));
  }, [mangaId]);

  const [breakdown, setBreakdown] = useState("total");
  const query = periodQuery(readPeriod(params));
  const { data: trend, error, loading } = usePeriodData(`/admin/stats/manga/${mangaId}/trend?${query}`);
  const { data: compareTrend, loading: compareLoading } = usePeriodData(
    compareManga && `/admin/stats/manga/${compareManga.id}/trend?${query}`
  );
  const dates = useMemo(() => bucketDates(trend?.unit, lang), [trend?.unit, lang]);

  if (notFound) return <div className="page-loading">{t("admin.dashboard.notFound")}</div>;
  if (!data) return <div className="page-loading">{t("common.loading")}</div>;

  const trimmedChapterQuery = chapterQuery.trim().toLowerCase();
  const visibleChapters = trimmedChapterQuery
    ? data.chapters.filter(
        (c) =>
          String(c.chapter_number).toLowerCase().includes(trimmedChapterQuery) ||
          (c.title || "").toLowerCase().includes(trimmedChapterQuery)
      )
    : data.chapters;

  // Chapters come back ordered by chapter_number, so walking them in order
  // groups each volume's chapters together and keeps the volumes themselves
  // in reading order. Chapters with no volume set collect under a null key,
  // rendered last as "No Volume" rather than being dropped.
  const volumeGroups = [];
  for (const chapter of data.chapters) {
    const key = chapter.volume ?? null;
    const existing = volumeGroups.find((g) => g.volume === key);
    if (existing) existing.chapters.push(chapter);
    else volumeGroups.push({ volume: key, chapters: [chapter] });
  }
  volumeGroups.sort((a, b) => {
    if (a.volume === null) return 1;
    if (b.volume === null) return -1;
    return Number(a.volume) - Number(b.volume);
  });
  const numberedVolumeCount = volumeGroups.filter((g) => g.volume !== null).length;

  // Both answers have to be for the same dates to share a chart, which they
  // aren't for a moment while a new period loads.
  const canCompare =
    compareManga && compareTrend && trend && ["from", "to", "unit", "audience"].every((key) => compareTrend[key] === trend[key]);
  const line = (key, color) => ({ key, label: t(`admin.stats.${key}`), color, values: trend.buckets.map((b) => b[key]) });
  const splitSeries = trend && [
    line("views_people", CHART_COLORS[0]),
    line("views_bots", CHART_COLORS[1]),
    ...(trend.total_unknown > 0 ? [line("views_unknown", CHART_COLORS[2])] : []),
  ];
  const totalSeries = trend && [
    { key: "primary", label: plainText(data.title), color: CHART_COLORS[0], values: trend.buckets.map((b) => b.views) },
    ...(canCompare
      ? [{ key: "compare", label: plainText(compareManga.title), color: CHART_COLORS[1], values: compareTrend.buckets.map((b) => b.views) }]
      : trend.previous_total !== null
        ? [{ key: "previous", label: t("admin.stats.previous"), reference: true, values: trend.buckets.map((b) => b.previous) }]
        : []),
  ];

  return (
    <div className="page admin-manga-stats-page">
      <p className="admin-hub-back dashboard-back">
        <Link to={`/admin/dashboard?${params}`}>
          <span className="material-symbols-outlined" aria-hidden="true">
            arrow_back
          </span>
          {t("admin.dashboard.title")}
        </Link>
      </p>
      <h1 dangerouslySetInnerHTML={{ __html: renderInlineMarkdown(data.title) }} />
      <p className="dashboard-activity-meta">
        {t(`admin.dashboard.workType.${data.work_type}`)} · {t("detail.by")}{" "}
        {data.uploader_display_name || data.uploader_username} · {t("admin.dashboard.uploaded")}{" "}
        {new Date(data.created_at).toLocaleString()}
      </p>

      <div className="dashboard-stat-grid">
        <StatTile label={t("admin.dashboard.totalViews")} value={data.view_count} format={formatNumber} />
        <StatTile
          label={`${t("admin.dashboard.avgRating")} (${data.rating_count})`}
          value={data.rating_count > 0 ? data.rating_average : null}
          format={(v) => v.toFixed(1)}
        />
        <StatTile label={t("admin.dashboard.totalChapters")} value={data.chapters.length} format={formatNumber} />
        <StatTile label={t("admin.dashboard.totalVolumes")} value={numberedVolumeCount} format={formatNumber} />
      </div>

      {volumeGroups.length > 0 && (
        <section className="dashboard-section admin-volume-section">
          <h2>{t("admin.dashboard.volumeBreakdown")}</h2>
          <ul className="admin-volume-list">
            {volumeGroups.map((group) => {
              const first = group.chapters[0];
              const last = group.chapters[group.chapters.length - 1];
              const views = group.chapters.reduce((sum, c) => sum + c.view_count, 0);
              return (
                <li key={group.volume ?? "none"} className="admin-volume-item">
                  <span className="admin-volume-name">
                    {group.volume === null
                      ? t("admin.dashboard.noVolume")
                      : `${t("detail.volume")} ${group.volume}`}
                  </span>
                  <span className="admin-volume-meta">
                    {group.chapters.length} {t("detail.chapters")} · Ch. {first.chapter_number}
                    {first.id !== last.id ? `–${last.chapter_number}` : ""}
                  </span>
                  <span className="admin-volume-views">
                    <span className="material-symbols-outlined" aria-hidden="true">
                      visibility
                    </span>
                    {views.toLocaleString()}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <PeriodFilter shown={trend} earliest={trend?.earliest} />
      <section className="dashboard-card dashboard-card-wide manga-trend">
        <div className="dashboard-trend-header">
          <h2>{t("admin.dashboard.viewsOverTime")}</h2>
          <AdminMangaSearch placeholder={t("admin.dashboard.compareWith")} excludeId={Number(mangaId)} onSelect={setCompareManga} />
        </div>
        {compareManga && (
          <p className="dashboard-compare-hint">
            {t("admin.dashboard.comparing")}{" "}
            <strong dangerouslySetInnerHTML={{ __html: renderInlineMarkdown(compareManga.title) }} />
            <button
              type="button"
              className="dashboard-compare-clear"
              aria-label={t("admin.dashboard.stopComparing")}
              onClick={() => setCompareManga(null)}
            >
              &times;
            </button>
          </p>
        )}
        {error && (
          <p className="traffic-error" role="alert">
            {t("admin.server.loadError")}: {error.message}
          </p>
        )}
        {!trend && !error && <p className="empty-state">{t("common.loading")}</p>}
        {trend && (
          <div className={loading || compareLoading ? "dashboard-loading" : ""}>
            <div className="dashboard-stat-grid">
              <StatTile
                label={t("admin.stats.viewsInPeriod")}
                value={trend.total}
                previous={trend.previous_total}
                format={formatNumber}
                moreIsBetter
              />
              <StatTile label={t("admin.audience.people")} value={trend.split_from ? trend.total_people : null} format={formatNumber} />
              <StatTile label={t("admin.audience.bots")} value={trend.split_from ? trend.total_bots : null} format={formatNumber} />
              {canCompare && <StatTile label={plainText(compareManga.title)} value={compareTrend.total} format={formatNumber} />}
            </div>
            <BreakdownToggle options={["total", "audience"]} value={breakdown} onChange={setBreakdown} />
            {(breakdown === "audience" || trend.audience !== "all") && (
              <p className="chart-note">
                {trend.split_from ? `${t("admin.audience.since")} ${formatDay(trend.split_from, lang)}` : t("admin.audience.notYet")}
              </p>
            )}
            <TimeChart
              key={breakdown}
              title={t("admin.dashboard.viewsOverTime")}
              points={trend.buckets}
              dates={dates}
              series={breakdown === "audience" ? splitSeries : totalSeries}
              stacked={breakdown === "audience"}
              defaultKind={breakdown === "audience" ? "bar" : "line"}
              wholeNumbers
              height={280}
            />
          </div>
        )}
      </section>

      {data.most_viewed_chapter && (
        <p className="dashboard-highlight">
          {t("admin.dashboard.mostViewedChapter")}: <strong>Ch. {data.most_viewed_chapter.chapter_number}</strong>
          {data.most_viewed_chapter.title ? ` — ${data.most_viewed_chapter.title}` : ""} (
          {data.most_viewed_chapter.view_count.toLocaleString()} {t("detail.views")})
        </p>
      )}

      {data.chapters.length === 0 ? (
        <p className="empty-state">{t("admin.dashboard.noChapters")}</p>
      ) : (
        <>
          {data.chapters.length > 5 && (
            <input
              type="search"
              className="browse-search-input dashboard-chapter-search"
              value={chapterQuery}
              onChange={(e) => setChapterQuery(e.target.value)}
              placeholder={t("admin.dashboard.searchChapters")}
            />
          )}
          {visibleChapters.length === 0 ? (
            <p className="empty-state">{t("admin.dashboard.noResults")}</p>
          ) : (
            <div className="line-chart-table-wrap">
            <table className="dashboard-table">
              <thead>
                <tr>
                  <th>{t("detail.chapters")}</th>
                  <th>{t("detail.volume")}</th>
                  <th>{t("admin.dashboard.uploaded")}</th>
                  <th>{t("detail.views")}</th>
                </tr>
              </thead>
              <tbody>
                {visibleChapters.map((c) => (
                  <tr
                    key={c.id}
                    className={data.most_viewed_chapter?.id === c.id ? "dashboard-table-row-highlight" : ""}
                  >
                    <td>
                      Ch. {c.chapter_number}
                      {c.title ? ` — ${c.title}` : ""}
                    </td>
                    <td>{c.volume != null ? c.volume : "—"}</td>
                    <td>{new Date(c.created_at).toLocaleString()}</td>
                    <td>{c.view_count.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
