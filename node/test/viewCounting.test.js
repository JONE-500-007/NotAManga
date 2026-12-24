const { stubDatabase, serve } = require("./helpers");
const { test } = require("node:test");
const assert = require("node:assert");
const mangaRoutes = require("../routes/manga.routes");

test("every view is counted, and marked as a person's or a bot's", async (t) => {
  const events = [];
  let counted = 0;
  stubDatabase((sql, params) => {
    if (sql.includes("INSERT INTO view_events")) events.push(params);
    if (sql.includes("UPDATE manga SET view_count")) counted += 1;
    if (sql.includes("FROM chapters WHERE id = $1")) return [{ id: 7, manga_id: 1, chapter_number: 1 }];
    if (/FROM manga\b/.test(sql)) return [{ id: 1, uploader_id: 99, work_type: "manga", visibility: "public" }];
    return [];
  });
  const base = await serve(t, mangaRoutes);
  const agents = ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0", "Mozilla/5.0 (compatible; Googlebot/2.1)"];
  for (const agent of agents) {
    const res = await fetch(`${base}/manga/1/chapters/7`, { headers: { "User-Agent": agent } });
    assert.equal(res.status, 200, await res.text());
  }
  assert.equal(counted, 2);
  assert.deepEqual(events.map((e) => e.at(-1)), [false, true]);
});
