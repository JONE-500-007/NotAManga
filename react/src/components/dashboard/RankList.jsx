import { Link } from "react-router-dom";
import { useLanguage } from "../../context/LanguageContext";
import { renderInlineMarkdown } from "../../utils/renderMarkdown";

// items: [{ key, title (may contain markup), meta?, value, to?, cover? }].
// `cover` is an image path, or null for a title without one.
export default function RankList({ items }) {
  const { t } = useLanguage();
  if (items.length === 0) return <p className="empty-state">{t("admin.dashboard.noData")}</p>;
  const highest = Math.max(1, ...items.map((item) => item.value));

  return (
    <ol className="dashboard-rank-list">
      {items.map((item) => {
        const Row = item.to ? Link : "div";
        return (
          <li key={item.key}>
            <Row {...(item.to ? { to: item.to } : {})} className={`dashboard-rank-row${item.to ? "" : " dashboard-rank-row-static"}`}>
              {item.cover && <img src={item.cover} alt="" />}
              {item.cover === null && <div className="dashboard-rank-cover-placeholder" />}
              <span className="dashboard-rank-info">
                <span dangerouslySetInnerHTML={{ __html: renderInlineMarkdown(item.title) }} />
                {item.meta && <span className="dashboard-rank-meta">{item.meta}</span>}
                <span className="dashboard-bar-track">
                  <span className="dashboard-bar-fill" style={{ "--bar-fill": `${(item.value / highest) * 100}%` }} />
                </span>
              </span>
              <span className="dashboard-rank-value">{item.value.toLocaleString("en-US")}</span>
            </Row>
          </li>
        );
      })}
    </ol>
  );
}
