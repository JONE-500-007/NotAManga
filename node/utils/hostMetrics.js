// Reads the VPS's own CPU, memory, disk and network figures. Runs inside a
// container, so it needs the host's /proc mounted (see "monitor" in
// docker-compose.prod.yml).
const fs = require("fs/promises");

const PROC = process.env.HOST_PROC || "/host/proc";
// Traffic to and from containers and VPNs also crosses the real network card,
// so counting these too would count it twice.
const VIRTUAL_INTERFACE = /^(?:lo|docker|br-|veth|virbr|tun|tap|wg|tailscale|cni|flannel)/;

// Counters since boot: the caller compares two readings.
function parseCpu(stat) {
  const fields = stat.match(/^cpu\s+(.+)$/m)[1].trim().split(/\s+/).map(Number);
  // user nice system idle iowait irq softirq steal; the guest fields after
  // these are already included in user and nice.
  const total = fields.slice(0, 8).reduce((sum, n) => sum + n, 0);
  return { total, idle: fields[3] + fields[4] };
}

function parseMemory(meminfo) {
  const bytes = (key) => Number(meminfo.match(new RegExp(`^${key}:\\s+(\\d+)`, "m"))?.[1] || 0) * 1024;
  return {
    mem_total: bytes("MemTotal"),
    mem_used: bytes("MemTotal") - bytes("MemAvailable"),
    swap_total: bytes("SwapTotal"),
    swap_used: bytes("SwapTotal") - bytes("SwapFree"),
  };
}

function parseNetwork(dev) {
  let rx = 0;
  let tx = 0;
  for (const line of dev.split("\n")) {
    const match = line.match(/^\s*([^:\s]+):\s*(.+)$/);
    if (!match || VIRTUAL_INTERFACE.test(match[1])) continue;
    const fields = match[2].trim().split(/\s+/).map(Number);
    rx += fields[0];
    tx += fields[8];
  }
  return { rx, tx };
}

async function readHost() {
  const [stat, meminfo, loadavg, dev, disk] = await Promise.all([
    fs.readFile(`${PROC}/stat`, "utf8"),
    fs.readFile(`${PROC}/meminfo`, "utf8"),
    fs.readFile(`${PROC}/loadavg`, "utf8"),
    // Process 1 is the host's init, so this is the host's network rather than
    // this container's. The rest is still worth having without it.
    fs.readFile(`${PROC}/1/net/dev`, "utf8").catch(() => null),
    // A container's root sits on the disk that holds Docker's data.
    fs.statfs("/"),
  ]);
  const diskUsed = (disk.blocks - disk.bfree) * disk.bsize;
  return {
    cpu: parseCpu(stat),
    network: dev && parseNetwork(dev),
    load1: Number(loadavg.split(" ")[0]),
    ...parseMemory(meminfo),
    disk_used: diskUsed,
    disk_total: diskUsed + disk.bavail * disk.bsize,
  };
}

module.exports = { readHost, parseCpu, parseMemory, parseNetwork };
