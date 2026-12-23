// Rules shared by the pages crawlers fetch (routes/pageHtml.routes.js) and
// the sitemap (routes/sitemap.routes.js), so the two can't disagree about
// what's worth indexing.

// A tag with fewer public works than this is marked noindex and left out of
// the sitemap. 1 = only hide tags that would show an empty page.
const MIN_INDEXABLE_TAG_WORKS = 1;

// updated_at was added to existing tables with DEFAULT NOW(), which stamped
// every row that already existed with the moment of that migration rather
// than a real edit. Those rows all carry the table's earliest updated_at, so
// created_at is the truthful date for them.
function lastModifiedSql(alias, table) {
  return `CASE WHEN ${alias}.updated_at = (SELECT MIN(updated_at) FROM ${table})
               THEN ${alias}.created_at ELSE ${alias}.updated_at END`;
}

module.exports = { MIN_INDEXABLE_TAG_WORKS, lastModifiedSql };
