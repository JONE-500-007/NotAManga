import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import { useLanguage } from "../context/LanguageContext";
import { useReaderSettings } from "../hooks/useReaderSettings";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { markdownToPlainText } from "../utils/renderMarkdown";
import ReaderSettingsPanel from "../components/ReaderSettingsPanel";

const HIDE_DELAY_MS = 2500;

// How many groups (single pages, or spreads in double-page mode) paged mode
// loads around the current one, so flipping forward/back doesn't wait on
// the network.
const PRELOAD_AHEAD = 3;
const PRELOAD_BEHIND = 1;

function formatGroupLabel(group) {
  if (!group) return "";
  const first = group.startIndex + 1;
  const last = group.startIndex + group.pages.length;
  return first === last ? `${first}` : `${first}-${last}`;
}

export default function ReaderPage() {
  const { mangaId, chapterId } = useParams();
  const navigate = useNavigate();
  const { t } = useLanguage();
  const { settings, setMode, setDoublePage, setDirection, setShowProgress, setZoom } = useReaderSettings();

  const [chapter, setChapter] = useState(null);
  const [notFound, setNotFound] = useState(false);
  const [manga, setManga] = useState(null);
  const [chapterList, setChapterList] = useState([]);
  const [groupIndex, setGroupIndex] = useState(0);
  const [visibleGroupIndex, setVisibleGroupIndex] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  // The chapter <select> lives inside the auto-hiding chrome, so letting the
  // hide timer run while its dropdown is open would yank the list away
  // mid-choice (and on mobile, where picking a chapter means scrolling a
  // native picker, that's the common case rather than an edge case).
  const [chapterSelectOpen, setChapterSelectOpen] = useState(false);

  const groupRefs = useRef([]);
  const hideTimerRef = useRef(null);
  const bottomBarRef = useRef(null);
  const imageAreaRef = useRef(null);
  const prevZoomRef = useRef(settings.zoom);

  useEffect(() => {
    setChapter(null);
    setNotFound(false);
    setGroupIndex(0);
    setVisibleGroupIndex(0);
    groupRefs.current = [];
    api
      .get(`/manga/${mangaId}/chapters/${chapterId}`)
      .then(setChapter)
      .catch(() => setNotFound(true));
  }, [mangaId, chapterId]);

  useEffect(() => {
    api.get(`/manga/${mangaId}`).then((data) => {
      setManga(data);
      setChapterList(data.chapters);
    });
  }, [mangaId]);

  // Default the spread direction from the manga's own format each time a
  // different manga is opened (manga reads right-to-left, comics/manhwa
  // read left-to-right) — the reader settings panel can still override it
  // for the rest of this session, same as any other reader setting.
  useEffect(() => {
    if (!manga) return;
    setDirection(manga.format === "comic" ? "ltr" : "rtl");
  }, [manga, setDirection]);

  useDocumentTitle(
    manga && chapter ? `${markdownToPlainText(manga.title)} - Ch. ${chapter.chapter_number}` : null
  );

  const groupSize = settings.doublePage ? 2 : 1;
  const totalPages = chapter?.pages.length ?? 0;

  // A spread's page order is a property of the work itself (manga pages
  // were drawn to sit first-page-on-the-right), so it follows the format
  // chosen at upload — not the Direction setting, which only decides which
  // arrow key / click zone means "next".
  const spreadRtl = manga ? manga.format !== "comic" : false;

  const groups = useMemo(() => {
    if (!chapter) return [];
    const result = [];
    for (let i = 0; i < chapter.pages.length; i += groupSize) {
      const groupPages = chapter.pages.slice(i, i + groupSize);
      result.push({
        startIndex: i,
        pages: spreadRtl ? [...groupPages].reverse() : groupPages,
      });
    }
    return result;
  }, [chapter, groupSize, spreadRtl]);

  useEffect(() => {
    setGroupIndex((i) => Math.min(i, Math.max(0, groups.length - 1)));
  }, [groups.length]);

  // Paged mode keeps every group it has shown (plus a few ahead) mounted as
  // hidden <img>s rather than rendering only the current one. Preloading via
  // `new Image()` wouldn't help for private works: each of their /uploads/
  // requests redirects to a freshly signed R2 URL (see
  // node/routes/uploadAccess.routes.js), so a second request for the same page
  // never hits the browser cache. Keeping
  // the <img> element itself alive is the only way a page that has already
  // loaded stays instantly available when the reader flips back to it.
  // Tied to the `groups` it was built for, so a new chapter or a double-page
  // toggle (which regroups every page) starts from an empty set. Updated
  // during render rather than in an effect so the newly mounted pages start
  // loading in the same paint as the page flip.
  const [mounted, setMounted] = useState({ groups, set: new Set() });
  const mountedGroups = mounted.groups === groups ? mounted.set : new Set();
  if (settings.mode === "paged" && groups.length > 0) {
    const from = Math.max(0, groupIndex - PRELOAD_BEHIND);
    const to = Math.min(groups.length - 1, groupIndex + PRELOAD_AHEAD);
    let next = null;
    for (let i = from; i <= to; i++) {
      if (!mountedGroups.has(i)) (next ??= new Set(mountedGroups)).add(i);
    }
    if (next || mounted.groups !== groups) setMounted({ groups, set: next ?? mountedGroups });
  }

  const goToPrevGroup = useCallback(() => {
    if (groupIndex === 0) {
      if (chapter?.prevChapterId) navigate(`/manga/${mangaId}/chapter/${chapter.prevChapterId}`);
      return;
    }
    setGroupIndex((i) => Math.max(0, i - 1));
  }, [groupIndex, chapter, mangaId, navigate]);

  const goToNextGroup = useCallback(() => {
    if (groupIndex + 1 >= groups.length) {
      if (chapter?.nextChapterId) navigate(`/manga/${mangaId}/chapter/${chapter.nextChapterId}`);
      return;
    }
    setGroupIndex((i) => i + 1);
  }, [groupIndex, groups.length, chapter, mangaId, navigate]);

  const goLeftZone = settings.direction === "ltr" ? goToPrevGroup : goToNextGroup;
  const goRightZone = settings.direction === "ltr" ? goToNextGroup : goToPrevGroup;

  useEffect(() => {
    if (settings.mode !== "paged" || !chapter) return;
    const handleKey = (e) => {
      if (e.key === "ArrowLeft") goLeftZone();
      if (e.key === "ArrowRight") goRightZone();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [settings.mode, chapter, goLeftZone, goRightZone]);

  useEffect(() => {
    if (settings.mode !== "longStrip" || !chapter) return;

    // Track every observed group's latest ratio (not just the ones in the
    // current callback batch) so "most visible" is always computed from a
    // complete, up-to-date picture — avoids flicker during scroll when only
    // some elements cross a threshold in a given callback.
    const ratios = new Map();

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          ratios.set(entry.target, entry.isIntersecting ? entry.intersectionRatio : 0);
        });

        let bestIndex = null;
        let bestRatio = 0;
        ratios.forEach((ratio, el) => {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestIndex = Number(el.dataset.index);
          }
        });
        if (bestIndex !== null) setVisibleGroupIndex(bestIndex);
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1] }
    );

    groupRefs.current.forEach((el) => el && observer.observe(el));
    return () => observer.disconnect();
  }, [settings.mode, chapter, groups.length]);

  // Auto-hide chrome (topbar + progress bar) while reading — unless
  // something inside it is mid-interaction, which would otherwise disappear
  // out from under the reader.
  const chromeLocked = showSettings || chapterSelectOpen;

  const scheduleHide = useCallback(() => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => setChromeVisible(false), HIDE_DELAY_MS);
  }, []);

  const showChrome = useCallback(() => {
    setChromeVisible(true);
    if (!chromeLocked) scheduleHide();
  }, [chromeLocked, scheduleHide]);

  useEffect(() => {
    if (chromeLocked) {
      setChromeVisible(true);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      return;
    }
    scheduleHide();
  }, [chromeLocked, scheduleHide]);

  useEffect(() => {
    window.addEventListener("mousemove", showChrome);
    window.addEventListener("touchstart", showChrome);
    window.addEventListener("scroll", showChrome, true);
    return () => {
      window.removeEventListener("mousemove", showChrome);
      window.removeEventListener("touchstart", showChrome);
      window.removeEventListener("scroll", showChrome, true);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [showChrome]);

  // Mobile browsers (notably iOS Chrome/Safari) can leave `position: fixed`
  // elements mispositioned when their auto-hiding toolbar collapses/expands,
  // because "fixed" is computed against a layout viewport that briefly goes
  // stale during the transition. Track the real visual viewport and nudge
  // the bottom bar to match it instead of trusting `bottom: 0` alone.
  useEffect(() => {
    const vv = window.visualViewport;
    const bar = bottomBarRef.current;
    if (!vv || !bar) return;

    const reposition = () => {
      const offset = window.innerHeight - vv.height - vv.offsetTop;
      bar.style.transform = offset > 0.5 ? `translateY(-${offset}px)` : "";
    };

    vv.addEventListener("resize", reposition);
    vv.addEventListener("scroll", reposition);
    reposition();

    return () => {
      vv.removeEventListener("resize", reposition);
      vv.removeEventListener("scroll", reposition);
    };
  }, [settings.showProgress]);

  // Changing zoom rescales every page uniformly, which shifts scroll-based
  // content underneath the viewport (the page you were reading visually
  // "jumps"). Since all content scales by the same factor, compensate by
  // scaling the current scroll offset by the same ratio, so the same
  // reading position stays under the viewport before and after the resize.
  useLayoutEffect(() => {
    const prevZoom = prevZoomRef.current;
    prevZoomRef.current = settings.zoom;
    if (prevZoom === settings.zoom) return;

    const ratio = settings.zoom / prevZoom;
    if (settings.mode === "longStrip") {
      window.scrollTo(0, window.scrollY * ratio);
    } else if (imageAreaRef.current) {
      imageAreaRef.current.scrollTop *= ratio;
      imageAreaRef.current.scrollLeft *= ratio;
    }
  }, [settings.zoom, settings.mode]);

  const currentGroup = settings.mode === "longStrip" ? groups[visibleGroupIndex] : groups[groupIndex];
  const currentPageDisplay = formatGroupLabel(currentGroup);
  const currentLastPage = currentGroup ? currentGroup.startIndex + currentGroup.pages.length : 0;
  const progressPercent = totalPages > 0 ? (currentLastPage / totalPages) * 100 : 0;

  if (notFound) return <div className="page-loading">{t("reader.notFound")}</div>;
  if (!chapter) return <div className="page-loading">{t("common.loading")}</div>;

  const isFirstGroup = groupIndex === 0;
  const isLastGroup = groupIndex + 1 >= groups.length;
  const prevDisabled = isFirstGroup && !chapter.prevChapterId;
  const nextDisabled = isLastGroup && !chapter.nextChapterId;
  const leftZoneDisabled = settings.direction === "ltr" ? prevDisabled : nextDisabled;
  const rightZoneDisabled = settings.direction === "ltr" ? nextDisabled : prevDisabled;

  const chapterOptionLabel = (c) => `Ch. ${c.chapter_number}${c.title ? ` - ${c.title}` : ""}`;
  const hasVolumes = chapterList.some((c) => c.volume != null);
  const volumeGroups = [];
  if (hasVolumes) {
    let lastVolume;
    let currentVolumeGroup = null;
    chapterList.forEach((c) => {
      if (c.volume !== lastVolume) {
        lastVolume = c.volume;
        currentVolumeGroup = { volume: c.volume, chapters: [] };
        volumeGroups.push(currentVolumeGroup);
      }
      currentVolumeGroup.chapters.push(c);
    });
  }

  const handleProgressSeek = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const targetPageIndex = Math.min(totalPages - 1, Math.floor(ratio * totalPages));
    const targetGroupIndex = groups.findIndex(
      (g) => targetPageIndex >= g.startIndex && targetPageIndex < g.startIndex + g.pages.length
    );
    if (targetGroupIndex === -1) return;
    if (settings.mode === "longStrip") {
      groupRefs.current[targetGroupIndex]?.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      setGroupIndex(targetGroupIndex);
    }
  };

  return (
    <div className="reader-page" style={{ "--reader-zoom": settings.zoom / 100 }}>
      <div className={`reader-chrome${chromeVisible ? "" : " chrome-hidden"}`}>
        <div className="reader-topbar">
          <Link to={`/manga/${mangaId}`} className="btn btn-ghost">
            &larr; <span className="reader-back-label">{t("reader.back")}</span>
          </Link>
          <select
            className="reader-chapter-select"
            value={chapterId}
            onChange={(e) => {
              setChapterSelectOpen(false);
              navigate(`/manga/${mangaId}/chapter/${e.target.value}`);
            }}
            // focus/blur rather than a click toggle: it covers the keyboard
            // path too, and blur fires whenever the native dropdown closes
            // (pick, Escape, or a tap outside), so the timer always resumes.
            onFocus={() => setChapterSelectOpen(true)}
            onBlur={() => setChapterSelectOpen(false)}
            aria-label={t("reader.selectChapter")}
          >
            {hasVolumes
              ? volumeGroups.map((g) => (
                  <optgroup
                    key={`volume-${g.volume ?? "none"}`}
                    label={g.volume != null ? `${t("detail.volume")} ${g.volume}` : t("detail.noVolume")}
                  >
                    {g.chapters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {chapterOptionLabel(c)}
                      </option>
                    ))}
                  </optgroup>
                ))
              : chapterList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {chapterOptionLabel(c)}
                  </option>
                ))}
          </select>
          <div className="reader-topbar-right">
            <button
              className="btn btn-ghost reader-settings-btn"
              onClick={() => setShowSettings(true)}
              aria-label={t("reader.settings")}
            >
              ⚙ <span className="reader-settings-label">{t("reader.settings")}</span>
            </button>
          </div>
        </div>
      </div>

      {settings.mode === "paged" ? (
        <div
          ref={imageAreaRef}
          className={`reader-image-area${settings.showProgress ? " reader-content-with-bottom-bar" : ""}`}
        >
          <button
            className="reader-nav-zone reader-nav-prev"
            onClick={goLeftZone}
            disabled={leftZoneDisabled}
            aria-label={settings.direction === "ltr" ? t("reader.prev") : t("reader.next")}
          />
          {groups.map((group, index) => {
            const isActive = index === groupIndex;
            if (!isActive && !mountedGroups.has(index)) return null;
            return (
              <div
                key={group.startIndex}
                className={`reader-spread${group.pages.length > 1 ? " reader-spread-double" : ""}`}
                style={isActive ? undefined : { display: "none" }}
                onClick={showChrome}
              >
                {group.pages.map((page) => (
                  <img
                    key={page.page_number}
                    src={page.image_path}
                    alt={`Page ${page.page_number}`}
                    className="reader-image"
                    decoding="async"
                    fetchPriority={isActive ? "high" : "low"}
                  />
                ))}
              </div>
            );
          })}
          <button
            className="reader-nav-zone reader-nav-next"
            onClick={goRightZone}
            disabled={rightZoneDisabled}
            aria-label={settings.direction === "ltr" ? t("reader.next") : t("reader.prev")}
          />
        </div>
      ) : (
        <div className={`reader-longstrip${settings.showProgress ? " reader-content-with-bottom-bar" : ""}`}>
          {/* Every group in the chapter is mounted up front for smooth scrolling
              (unlike paged mode, which only ever renders the current group), so
              without `loading="lazy"` the browser would fire off every page's
              request the instant the chapter opens — the worst case for anyone
              on a slow connection, since page 40 competes with page 1 for
              bandwidth. `loading="lazy"` defers each <img> until it's close to
              the viewport, so pages load in roughly the order the reader
              scrolls to them. Only the first group is eager, so the page the
              reader actually lands on doesn't wait on that same threshold. */}
          {groups.map((group, index) => (
            <div
              key={group.startIndex}
              ref={(el) => (groupRefs.current[index] = el)}
              data-index={index}
              className={`reader-spread reader-longstrip-group${group.pages.length > 1 ? " reader-spread-double" : ""}`}
              onClick={showChrome}
            >
              {group.pages.map((page) => (
                <img
                  key={page.page_number}
                  src={page.image_path}
                  alt={`Page ${page.page_number}`}
                  className="reader-image reader-longstrip-image"
                  loading={index === 0 ? "eager" : "lazy"}
                  decoding="async"
                  fetchPriority={index === 0 ? "high" : "auto"}
                />
              ))}
            </div>
          ))}
          <div className="reader-end-card">
            <p>{t("reader.nextChapterPrompt")}</p>
            {chapter.nextChapterId && (
              <button
                className="btn btn-accent"
                onClick={() => navigate(`/manga/${mangaId}/chapter/${chapter.nextChapterId}`)}
              >
                {t("reader.nextChapter")} &rarr;
              </button>
            )}
          </div>
        </div>
      )}

      {settings.showProgress && (
        <div className="reader-bottom-bar" ref={bottomBarRef}>
          <div
            className="reader-bottom-progress-track"
            onClick={handleProgressSeek}
            role="slider"
            aria-label={t("reader.showProgress")}
            aria-valuemin={1}
            aria-valuemax={totalPages}
            aria-valuenow={currentLastPage}
          >
            <div className="reader-bottom-progress-fill" style={{ width: `${progressPercent}%` }} />
          </div>
          <span className="reader-bottom-counter">
            {currentPageDisplay} / {totalPages}
          </span>
        </div>
      )}

      {showSettings && (
        <ReaderSettingsPanel
          settings={settings}
          setMode={setMode}
          setDoublePage={setDoublePage}
          setDirection={setDirection}
          setShowProgress={setShowProgress}
          setZoom={setZoom}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}
