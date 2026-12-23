const { test } = require("node:test");
const assert = require("node:assert");
const { Readable } = require("node:stream");
const { stubDatabase, serve } = require("./helpers");
const { sign } = require("../utils/jwt");
const { client } = require("../utils/r2Client");
const uploadAccessRoutes = require("../routes/uploadAccess.routes");

const UUID = "4432def8-49d5-47b6-a767-446c7fd525a3";
const owner = `token=${sign({ id: 9, username: "u", role: "uploader" })}`;
let requestedKeys = [];

// R2 claims every object is text/html, as a malicious upload could make it.
client.send = async (command) => {
  const { Key, IfNoneMatch } = command.input;
  requestedKeys.push(Key);
  const fail = (httpStatusCode) => Object.assign(new Error("r2"), { $metadata: { httpStatusCode } });
  if (Key.includes("missing")) throw fail(404);
  if (IfNoneMatch === '"tag"') throw fail(304);
  return { Body: Readable.from([Buffer.from("bytes")]), ContentLength: 5, ContentType: "text/html", ETag: '"tag"' };
};

function database(sql, [id]) {
  if (sql.includes("manga_visible_roles")) return [];
  return { 1: [{ id: 1, uploader_id: 9, is_private: false }], 2: [{ id: 2, uploader_id: 9, is_private: true }] }[id];
}

test("public images are streamed and publicly cacheable", async (t) => {
  stubDatabase(database);
  const base = await serve(t, uploadAccessRoutes);
  const url = `${base}/uploads/manga/1/chapters/3/${UUID}.jpg`;

  // Even for a logged-in reader: Set-Cookie would stop the edge caching it.
  const res = await fetch(url, { headers: { cookie: owner } });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "bytes");
  assert.equal(res.headers.get("content-type"), "image/jpeg");
  assert.equal(res.headers.get("cache-control"), "public, max-age=31536000, s-maxage=3600, immutable");
  assert.equal(res.headers.get("set-cookie"), null);

  assert.equal((await fetch(url, { headers: { "if-none-match": '"tag"' } })).status, 304);
  const head = await fetch(url, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), "5");
});

test("private images are never cacheable and never streamed", async (t) => {
  stubDatabase(database);
  const base = await serve(t, uploadAccessRoutes);
  const url = `${base}/uploads/manga/2/covers/${UUID}.jpg`;
  requestedKeys = [];

  const denied = await fetch(url, { redirect: "manual" });
  assert.equal(denied.status, 404);
  assert.equal(denied.headers.get("cache-control"), "no-store");

  const allowed = await fetch(url, { redirect: "manual", headers: { cookie: owner } });
  assert.equal(allowed.status, 302);
  assert.equal(allowed.headers.get("cache-control"), "no-store");
  assert.match(allowed.headers.get("location"), /X-Amz-Signature=/);
  assert.deepEqual(requestedKeys, []);
});

test("a public work's id can't be used to reach another work's files", async (t) => {
  stubDatabase(database);
  const base = await serve(t, uploadAccessRoutes);
  const { port } = new URL(base);
  requestedKeys = [];
  // fetch() resolves dot segments itself, so these go out as a raw request.
  for (const path of ["/uploads/manga/1/../2/covers/a.jpg", "/uploads/manga/1/%2e%2e/2/a.jpg", "/uploads/users/..%2fmanga/2/a.jpg"]) {
    const status = await new Promise((resolve, reject) =>
      require("node:http").get({ port, path }, (res) => resolve(res.resume().statusCode)).on("error", reject)
    );
    assert.equal(status, 404, path);
  }
  assert.deepEqual(requestedKeys, []);
});

test("fixed-name assets get a short lifetime, missing files none", async (t) => {
  stubDatabase(database);
  const base = await serve(t, uploadAccessRoutes);
  const cacheControl = async (path) => (await fetch(base + path)).headers.get("cache-control");
  assert.equal(await cacheControl(`/uploads/link-site-icons/${UUID}.png`), "public, max-age=31536000, immutable");
  assert.equal(await cacheControl("/uploads/defaults/profile_default.jpg"), "public, max-age=86400");
  assert.equal(await cacheControl("/uploads/link-site-icons/missing.png"), "no-store");
});

test("a file type we never store is downloaded, not rendered", async (t) => {
  stubDatabase(database);
  const base = await serve(t, uploadAccessRoutes);
  const res = await fetch(`${base}/uploads/users/1/avatars/${UUID}.html`);
  assert.equal(res.headers.get("content-type"), "application/octet-stream");
  assert.equal(res.headers.get("content-disposition"), "attachment");
});
