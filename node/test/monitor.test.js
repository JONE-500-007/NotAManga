require("./helpers");
const { test } = require("node:test");
const assert = require("node:assert");
const { parseCpu, parseMemory, parseNetwork } = require("../utils/hostMetrics");
const { decodeLogStream } = require("../utils/dockerApi");
const { parseLog, describeEvent } = require("../utils/serverLogs");
const { rates } = require("../monitor");

test("host figures are read from /proc", () => {
  assert.deepEqual(parseCpu("cpu  100 0 50 800 50 0 0 0 7 0\ncpu0 1 1 1 1\n"), { total: 1000, idle: 850 });
  const memory = parseMemory("MemTotal: 1000 kB\nMemFree: 1 kB\nMemAvailable: 400 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n");
  assert.deepEqual(memory, { mem_total: 1024000, mem_used: 614400, swap_total: 0, swap_used: 0 });
});

test("only real network cards are counted", () => {
  const line = (name, rx, tx) => `${name}: ${rx} 1 0 0 0 0 0 0 ${tx} 1 0 0 0 0 0 0`;
  const dev = ["Inter-| Receive | Transmit", " face |bytes |bytes", line("    lo", 9, 9), line("  eth0", 100, 20), line("docker0", 9, 9), line("veth12ab", 9, 9), line("br-55aa", 9, 9)].join("\n");
  assert.deepEqual(parseNetwork(dev), { rx: 100, tx: 20 });
});

test("rates need two readings and survive counters restarting", () => {
  assert.deepEqual(rates({ at: 0, rx: 100, tx: 0 }, { at: 2000, rx: 300, tx: 50 }), { net_rx_rate: 100, net_tx_rate: 25 });
  const unknown = { net_rx_rate: null, net_tx_rate: null };
  assert.deepEqual(rates(undefined, { at: 1, rx: 1, tx: 1 }), unknown);
  assert.deepEqual(rates({ at: 0, rx: 100, tx: 0 }, { at: 2000, rx: 5, tx: 5 }), unknown);
});

test("Docker's framed log output is decoded, even when a line spans frames", () => {
  const frame = (text) => {
    const header = Buffer.alloc(8);
    header[0] = 2;
    header.writeUInt32BE(Buffer.byteLength(text), 4);
    return Buffer.concat([header, Buffer.from(text)]);
  };
  assert.equal(decodeLogStream(Buffer.concat([frame("สวัส"), frame("ดี\n")])), "สวัสดี\n");
  assert.equal(decodeLogStream(Buffer.alloc(0)), "");
});

test("log lines are grouped, levelled and stripped of visitor addresses", () => {
  const at = "2026-12-24T10:00:00.123456789Z";
  const logs = parseLog("web", [
    `${at} TypeError: x is undefined`,
    `${at}     at handler (/app/server.js:1:1)`,
    `${at} 2026/12/24 [warn] 1#1: upstream slow, client: 203.0.113.9, server: _`,
    `${at} 2026-12-24 UTC [27] LOG:  checkpoint starting: time`,
    "",
  ].join("\n"));
  assert.deepEqual(logs.map((l) => l.level), ["error", "warning"]);
  assert.match(logs[0].message, /undefined\n\s+at handler/);
  assert.match(logs[1].message, /client: \[hidden\], server/);
});

test("a stopped container is described with its exit code", () => {
  const event = describeEvent({ Action: "die", time: 1798106400, Actor: { Attributes: { name: "db", exitCode: "137" } } });
  assert.deepEqual([event.source, event.level, event.message], ["db", "event", "Container stopped (exit code 137)"]);
});
