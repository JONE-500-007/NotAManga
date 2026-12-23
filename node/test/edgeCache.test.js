require("./helpers");
const { test } = require("node:test");
const assert = require("node:assert");

test("purges are batched, keep the folder's slash, and are retried", async (t) => {
  process.env.CF_ZONE_ID = "zone";
  process.env.CF_PURGE_TOKEN = "token";
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(AbortSignal, "timeout", () => undefined);
  const calls = [];
  let ok = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(JSON.parse(options.body).prefixes);
    return { ok, status: ok ? 200 : 429 };
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  const { purgeUploads, edgeMaxAge } = require("../utils/edgeCache");
  assert.equal(edgeMaxAge(), 30 * 24 * 60 * 60);
  purgeUploads("manga/12/");
  purgeUploads("users/1/avatars/a.jpg");
  t.mock.timers.tick(1000);
  await settle();
  const expected = ["www.example.test/uploads/manga/12/", "www.example.test/uploads/users/1/avatars/a.jpg"];
  assert.deepEqual(calls, [expected]);

  ok = true;
  t.mock.timers.tick(20000);
  await settle();
  assert.deepEqual(calls, [expected, expected]);
  t.mock.timers.tick(60000);
  await settle();
  assert.equal(calls.length, 2);
});
