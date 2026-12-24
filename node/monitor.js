// Samples the server and its containers once a minute into Postgres, along
// with the containers' error output and start/stop events. The admin "Server"
// page reads it back through routes/server.routes.js.
//
// Runs as its own container ("monitor" in docker-compose.prod.yml) because
// reading from Docker takes its socket, which amounts to root on the host. It
// has no open ports; the backend, which does face visitors, never gets it.
const os = require("os");
const pool = require("./db/pool");
const { readHost } = require("./utils/hostMetrics");
const docker = require("./utils/dockerApi");
const { parseLog, describeEvent } = require("./utils/serverLogs");

const INTERVAL_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const METRICS_KEEP_DAYS = 365;
const LOGS_KEEP_DAYS = 365;
// Bounds the table if something fails in a loop.
const MAX_LOG_ROWS = 1000000;
const MAX_LINES_PER_SAMPLE = 200;
const CLEANUP_EVERY = 60; // samples

const PROJECT_LABEL = "com.docker.compose.project";

let previousHost = null; // { at, cpu, network }
let previousNetworks = new Map(); // container id -> { at, rx, tx }
let logsReadUntil = null;
const lastErrors = new Map();

// These end up in the log being collected, so a lasting problem is reported
// once rather than every minute.
function report(task, err) {
  const message = err ? err.message || err.code || String(err) : null;
  if (message && lastErrors.get(task) !== message) console.error(`Monitor error (${task}): ${message}`);
  lastErrors.set(task, message);
}

async function attempt(task, run) {
  try {
    const result = await run();
    report(task, null);
    return result;
  } catch (err) {
    report(task, err);
    return null;
  }
}

// Bytes per second between two counter readings; null when there's nothing to
// compare with, or the counters restarted from zero.
function rates(before, now) {
  if (!before || !now || now.rx < before.rx || now.tx < before.tx) return { net_rx_rate: null, net_tx_rate: null };
  const elapsed = (now.at - before.at) / 1000;
  return {
    net_rx_rate: Math.round((now.rx - before.rx) / elapsed),
    net_tx_rate: Math.round((now.tx - before.tx) / elapsed),
  };
}

const share = (part, whole) => (whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : null);

async function sampleHost(at) {
  const { cpu, network, ...values } = await readHost();
  const current = { at: at.getTime(), cpu, network: network && { at: at.getTime(), ...network } };
  const elapsed = previousHost ? cpu.total - previousHost.cpu.total : 0;
  const idle = previousHost ? cpu.idle - previousHost.cpu.idle : 0;
  const row = {
    recorded_at: at,
    cpu_percent: share(elapsed - idle, elapsed),
    ...values,
    ...rates(previousHost?.network, current.network),
  };
  previousHost = current;
  return row;
}

async function sampleContainer(container, at) {
  const row = {
    recorded_at: at,
    name: container.Names[0].replace(/^\//, ""),
    state: container.State,
    cpu_percent: null,
    mem_used: null,
    net_rx_rate: null,
    net_tx_rate: null,
  };
  if (container.State !== "running") return { row };

  // One container disappearing mid-sample shouldn't lose the others.
  const stats = await docker.containerStats(container.Id).catch(() => null);
  if (!stats?.memory_stats?.usage) return { row };
  // Share of the whole server, not of one core, so it compares with the host's.
  row.cpu_percent = share(
    stats.cpu_stats.cpu_usage.total_usage - stats.precpu_stats.cpu_usage.total_usage,
    stats.cpu_stats.system_cpu_usage - stats.precpu_stats.system_cpu_usage
  );
  // Like `docker stats`: file cache the kernel can drop isn't really in use.
  row.mem_used = stats.memory_stats.usage - (stats.memory_stats.stats?.inactive_file || 0);
  const network = { at: Date.now(), rx: 0, tx: 0 };
  for (const { rx_bytes, tx_bytes } of Object.values(stats.networks || {})) {
    network.rx += rx_bytes;
    network.tx += tx_bytes;
  }
  Object.assign(row, rates(previousNetworks.get(container.Id), network));
  return { row, id: container.Id, network };
}

async function sampleContainers(containers, at) {
  const samples = await Promise.all(containers.map((c) => sampleContainer(c, at)));
  previousNetworks = new Map(samples.filter((s) => s.network).map((s) => [s.id, s.network]));
  return samples.map((s) => s.row);
}

// Column names are this file's own constants, never input.
function insertRows(table, columns, rows) {
  if (rows.length === 0) return null;
  const list = columns.map((c) => c.split(" ")[0]).join(", ");
  return pool.query(
    `INSERT INTO ${table} (${list}) SELECT ${list} FROM jsonb_to_recordset($1::jsonb) AS r(${columns.join(", ")})`,
    [JSON.stringify(rows)]
  );
}

const HOST_COLUMNS = [
  "recorded_at TIMESTAMPTZ", "cpu_percent REAL", "load1 REAL", "mem_used BIGINT", "mem_total BIGINT",
  "swap_used BIGINT", "swap_total BIGINT", "disk_used BIGINT", "disk_total BIGINT",
  "net_rx_rate BIGINT", "net_tx_rate BIGINT",
];
const CONTAINER_COLUMNS = [
  "recorded_at TIMESTAMPTZ", "name TEXT", "state TEXT", "cpu_percent REAL", "mem_used BIGINT",
  "net_rx_rate BIGINT", "net_tx_rate BIGINT",
];
const LOG_COLUMNS = ["logged_at TIMESTAMPTZ", "source TEXT", "level TEXT", "message TEXT"];

async function collectLogs(containers, until) {
  if (!logsReadUntil) {
    // Pick up where the last run stopped, within reason.
    const { rows } = await pool.query("SELECT MAX(recorded_at) AS last FROM server_metrics WHERE recorded_at < $1", [until]);
    const oldest = until.getTime() - DAY_MS;
    logsReadUntil = new Date(Math.max(oldest, rows[0].last ? new Date(rows[0].last).getTime() : 0));
  }
  // Only this site's own containers: the server may run other people's too.
  const self = containers.find((c) => c.Id.startsWith(os.hostname()));
  const project = self?.Labels?.[PROJECT_LABEL];
  const isOurs = (labels) => !project || labels?.[PROJECT_LABEL] === project;

  const events = await docker.containerEvents(logsReadUntil, until);
  const logs = await Promise.all(
    containers
      .filter((c) => isOurs(c.Labels))
      .map(async (c) => {
        const text = await docker.containerErrorLog(c.Id, logsReadUntil, until, MAX_LINES_PER_SAMPLE).catch(() => "");
        return parseLog(c.Names[0].replace(/^\//, ""), text);
      })
  );
  const entries = [...events.filter((e) => isOurs(e.Actor.Attributes)).map(describeEvent), ...logs.flat()];
  entries.sort((a, b) => Date.parse(a.logged_at) - Date.parse(b.logged_at));
  await insertRows("server_logs", LOG_COLUMNS, entries);
  logsReadUntil = until;
}

async function cleanUp() {
  await pool.query("DELETE FROM server_metrics WHERE recorded_at < NOW() - make_interval(days => $1::int)", [METRICS_KEEP_DAYS]);
  await pool.query("DELETE FROM container_metrics WHERE recorded_at < NOW() - make_interval(days => $1::int)", [METRICS_KEEP_DAYS]);
  await pool.query(
    `DELETE FROM server_logs
     WHERE logged_at < NOW() - make_interval(days => $1::int) OR id <= (SELECT MAX(id) FROM server_logs) - $2::int`,
    [LOGS_KEEP_DAYS, MAX_LOG_ROWS]
  );
}

async function sample() {
  const at = new Date();
  const [host, containers] = await Promise.all([
    attempt("server", () => sampleHost(at)),
    attempt("docker", () => docker.listContainers()),
  ]);
  if (containers) {
    const rows = await sampleContainers(containers, at);
    await attempt("saving containers", () => insertRows("container_metrics", CONTAINER_COLUMNS, rows));
    await attempt("logs", () => collectLogs(containers, at));
  }
  // Last: the page treats a new row here as "this sample is complete".
  if (host) await attempt("saving server", () => insertRows("server_metrics", HOST_COLUMNS, [host]));
}

async function run() {
  for (let count = 0; ; count++) {
    const startedAt = Date.now();
    await sample();
    if (count % CLEANUP_EVERY === 0) await attempt("cleanup", cleanUp);
    await new Promise((resolve) => setTimeout(resolve, Math.max(1000, INTERVAL_MS - (Date.now() - startedAt))));
  }
}

if (require.main === module) {
  // An idle database connection dropping (Postgres restarting) is an "error"
  // event that would otherwise end the process.
  pool.on("error", (err) => report("database", err));
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(0));
  run();
}

module.exports = { sample, cleanUp, rates };
