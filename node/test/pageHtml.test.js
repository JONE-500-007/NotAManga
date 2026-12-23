const { test } = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const { stubDatabase, serve } = require("./helpers");
const { sign } = require("../utils/jwt");

const SHELL = `<!doctype html><html><head><title>JustSomeManga</title>
<meta name="description" content="home" /><meta property="og:title" content="home" />
<script type="module" src="/assets/index-abc.js"></script></head>
<body><div id="root"></div></body></html>`;

const frontend = http.createServer((req, res) => res.end(SHELL)).listen(0);
frontend.unref();
process.env.FRONTEND_INTERNAL_URL = `http://127.0.0.1:${frontend.address().port}`;
const pageHtmlRoutes = require("../routes/pageHtml.routes");

const manga = {
  1: { id: 1, title: "**Public** $& <span style='color:red'>\"One\"</span>", description: "Desc", is_private: false, uploader_id: 9 },
  2: { id: 2, title: "Secret", description: "Hidden", is_private: true, uploader_id: 9 },
};

function database(sql, [id, second] = []) {
  if (sql.includes("FROM manga_tags")) return Number(id) === 5 ? [{ id: 1, title: "Public" }] : [];
  if (sql.includes("FROM manga_visible_roles")) return [];
  if (sql.includes("FROM manga ")) return manga[id] ? [manga[id]] : [];
  if (sql.includes("FROM chapters")) return id === "7" && second === "1" ? [{ id: 7, chapter_number: "3.5", title: null }] : [];
  if (sql.includes("FROM tags")) return ["5", "6"].includes(id) ? [{ id: Number(id), name: `Tag${id}` }] : [];
  return [];
}

test("existing pages get their own tags and a 200", async (t) => {
  stubDatabase(database);
  const base = await serve(t, pageHtmlRoutes);

  const res = await fetch(`${base}/manga/1`);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("etag"), null);
  assert.match(res.headers.get("content-type"), /text\/html/);
  assert.equal(html.match(/<title>/g).length, 1);
  assert.equal(html.match(/name="description"/g).length, 1);
  assert.ok(html.includes("<title>Public $&amp; &quot;One&quot; - JustSomeManga</title>"));
  assert.ok(html.includes('<link rel="canonical" href="https://www.example.test/manga/1" />'));
  assert.ok(html.includes("/assets/index-abc.js"));

  const chapter = await (await fetch(`${base}/manga/1/chapter/7`)).text();
  assert.match(chapter, /<h1>[^<]*Ch\. 3\.5<\/h1>/);
});

test("missing rows, wrong parents and out-of-range ids are 404", async (t) => {
  stubDatabase(database);
  const base = await serve(t, pageHtmlRoutes);
  for (const path of ["/manga/3", "/manga/99999999999", "/manga/abc", "/manga/1/chapter/8", "/manga/3/chapter/7", "/tags/4", "/users/1"]) {
    const res = await fetch(base + path);
    assert.equal(res.status, 404, path);
    assert.match(await res.text(), /name="robots" content="noindex/);
  }
});

test("a private work is indistinguishable from a missing one, except to its owner", async (t) => {
  stubDatabase(database);
  const base = await serve(t, pageHtmlRoutes);
  for (const path of ["/manga/2", "/manga/2/chapter/7"]) {
    const res = await fetch(base + path);
    assert.equal(res.status, 404);
    assert.ok(!(await res.text()).includes("Secret"));
  }
  const cookie = `token=${sign({ id: 9, username: "u", role: "uploader" })}`;
  const res = await fetch(`${base}/manga/2`, { headers: { cookie } });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Secret/);
});

test("tags list their works; an empty tag is noindex", async (t) => {
  stubDatabase(database);
  const base = await serve(t, pageHtmlRoutes);
  const full = await (await fetch(`${base}/tags/5`)).text();
  assert.match(full, /<h1>แท็ก: Tag5<\/h1>/);
  assert.match(full, /<a href="\/manga\/1">Public<\/a>/);
  assert.ok(!full.includes('name="robots"'));

  const empty = await fetch(`${base}/tags/6`);
  assert.equal(empty.status, 200);
  assert.match(await empty.text(), /name="robots" content="noindex, follow"/);
});
