const { test } = require("node:test");
const assert = require("node:assert");
const { parsePeriod, listBuckets, sumDays, onePeriodBack } = require("../utils/statsPeriod");

const NOW = Date.parse("2026-12-24T05:00:00Z");
const parse = (query, earliest = "2026-07-10") => parsePeriod(query, earliest, NOW);

test("the default is the last 30 finished days", () => {
  const period = parse({});
  assert.deepEqual([period.from, period.to, period.unit, period.days], ["2026-11-24", "2026-12-23", "day", 30]);
  assert.deepEqual([period.previousFrom, period.previousTo], ["2026-10-25", "2026-11-23"]);
  assert.equal(listBuckets(period).length, 30);
  assert.ok(listBuckets(period).every((b) => !b.partial));
});

test("weeks and months are trimmed to the chosen dates and marked", () => {
  assert.deepEqual(listBuckets(parse({ from: "2026-08-07", to: "2026-08-31", unit: "month" })), [
    { date: "2026-08-07", end: "2026-08-31", partial: true },
  ]);
  const weeks = listBuckets(parse({ from: "2026-08-07", to: "2026-08-31", unit: "week" }));
  assert.deepEqual(weeks[0], { date: "2026-08-07", end: "2026-08-09", partial: true });
  assert.deepEqual(weeks[1], { date: "2026-08-10", end: "2026-08-16", partial: false });
  assert.deepEqual(weeks.at(-1), { date: "2026-08-31", end: "2026-08-31", partial: true });
});

test("today is allowed but marked as unfinished", () => {
  const buckets = listBuckets(parse({ from: "2026-12-23", to: "2026-12-24" }));
  assert.deepEqual(buckets.map((b) => b.partial), [false, true]);
});

test("every unit adds up to the same total", () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({ day: onePeriodBack("2026-12-23", { days: i }), n: String(i) }));
  const totals = ["day", "week", "month"].map((unit) => {
    const period = parse({ from: "2026-08-07", to: "2026-12-02", unit });
    return listBuckets(period).reduce((sum, b) => sum + sumDays(rows, b.date, b.end, ["n"]).n, 0);
  });
  assert.equal(new Set(totals).size, 1);
});

test("all time starts at the first day with data", () => {
  assert.equal(parse({ from: "all", to: "2026-12-23" }).from, "2026-07-10");
  assert.equal(parse({ from: "all", to: "2026-12-23" }, null).from, "2026-12-23");
});

test("long ranges fall back to bigger units", () => {
  assert.equal(parse({ from: "2024-01-01", to: "2026-12-23", unit: "day" }).unit, "week");
  assert.equal(parse({ from: "2017-01-01", to: "2026-12-23", unit: "day" }).unit, "month");
});

test("unusable dates are refused", () => {
  for (const query of [
    { from: "2026-02-31", to: "2026-03-05" },
    { from: "2026-08-31", to: "2026-08-07" },
    { from: "2026-12-01", to: "2026-12-25" },
    { from: "1990-01-01", to: "2026-12-01" },
    { from: ["2026-08-01", "2026-08-02"], to: "2026-08-31" },
    { from: "'; DROP TABLE users", to: "2026-08-31" },
    { to: "nonsense" },
    { from: "", to: "" },
  ]) {
    assert.ok(parse(query).error, JSON.stringify(query));
  }
});
