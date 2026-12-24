process.env.CF_ZONE_ID = "zone";
process.env.CF_ANALYTICS_TOKEN = "token";
const { stubDatabase } = require("./helpers");
const { test } = require("node:test");
const assert = require("node:assert");
const { syncTraffic, trafficStatus } = require("../utils/trafficStats");

const reply = (zone) => ({ ok: true, status: 200, json: async () => ({ data: { viewer: { zones: [zone] } } }) });
const refuse = (message) => ({ ok: true, status: 200, json: async () => ({ data: null, errors: [{ message }] }) });

const DAY = {
  dimensions: { date: "2026-12-22" },
  uniq: { uniques: 120 },
  sum: { requests: 1000, cachedRequests: 400, bytes: 1, cachedBytes: 1, pageViews: 300, threats: 0 },
};

// Answers Cloudflare's queries and records what gets written.
function setUp(t, { totals, bots }) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-24T05:00:00Z") });
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "warn", () => {});
  const queries = [];
  const writes = { totals: [], bots: [] };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const { query } = JSON.parse(options.body);
    queries.push(query);
    if (query.includes("settings")) return refuse("no settings");
    return query.includes("httpRequests1dGroups") ? totals() : bots();
  });
  stubDatabase((sql, params) => {
    if (sql.includes("INSERT INTO site_traffic_daily")) writes.totals.push(...JSON.parse(params[0]));
    if (sql.includes("UPDATE site_traffic_daily")) writes.bots.push(params);
    if (sql.includes("MAX(date)")) return [{ last: "2026-12-22" }];
    if (sql.includes("bot_requests IS NULL")) return [{ date: "2026-12-22" }];
    return [];
  });
  return { queries, writes };
}

test("finished days are stored, with bots counted by user agent", async (t) => {
  const { queries, writes } = setUp(t, {
    totals: () => reply({ httpRequests1dGroups: [DAY] }),
    bots: () =>
      reply({
        total: [{ count: 900 }],
        agents: [
          { count: 700, dimensions: { userAgent: "Mozilla/5.0 Chrome/140.0.0.0" } },
          { count: 150, dimensions: { userAgent: "Googlebot/2.1" } },
          { count: 50, dimensions: { userAgent: "Googlebot-Image/1.0" } },
        ],
      }),
  });
  await syncTraffic();

  const totalsQuery = queries.find((q) => q.includes("httpRequests1dGroups("));
  assert.match(totalsQuery, /date_geq: "2026-12-20", date_leq: "2026-12-23"/);
  assert.equal(writes.totals[0].unique_visitors, 120);
  const [date, botRequests, classified, bots] = writes.bots[0];
  assert.deepEqual([date, botRequests, classified], ["2026-12-22", 200, 900]);
  assert.deepEqual(JSON.parse(bots), [{ name: "Google", category: "search", requests: 200 }]);
  assert.equal(trafficStatus().error, null);
  assert.equal(trafficStatus().botError, null);
});

test("a refused bot query keeps the totals and is reported", async (t) => {
  const { writes } = setUp(t, {
    totals: () => reply({ httpRequests1dGroups: [DAY] }),
    bots: () => refuse("does not have access to the path"),
  });
  await syncTraffic();
  assert.equal(writes.totals.length, 1);
  assert.equal(writes.bots.length, 0);
  assert.equal(trafficStatus().error, null);
  assert.match(trafficStatus().botError, /does not have access/);
});

test("errors in an HTTP 200 answer count as a failure", async (t) => {
  const { writes } = setUp(t, { totals: () => refuse("bad token"), bots: () => refuse("bad token") });
  await syncTraffic();
  assert.equal(writes.totals.length, 0);
  assert.equal(trafficStatus().error, "bad token");
});
