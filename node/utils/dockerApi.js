// The few read-only Docker Engine API calls the monitor needs.
const http = require("http");

const SOCKET = process.env.DOCKER_SOCKET || "/var/run/docker.sock";
const TIMEOUT_MS = 15000;

function get(path, query = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(
      { socketPath: SOCKET, path: `${path}?${new URLSearchParams(query)}`, headers: { Host: "docker" }, signal: AbortSignal.timeout(TIMEOUT_MS) },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("error", reject);
        res.on("end", () => {
          const body = Buffer.concat(chunks);
          if (res.statusCode === 200) resolve(body);
          else reject(new Error(`Docker answered HTTP ${res.statusCode}: ${body.toString().slice(0, 200)}`));
        });
      }
    );
    req.on("error", reject);
  });
}

const seconds = (date) => (date.getTime() / 1000).toFixed(3);

async function listContainers() {
  return JSON.parse(await get("/containers/json", { all: "1" }));
}

async function containerStats(id) {
  return JSON.parse(await get(`/containers/${id}/stats`, { stream: "false" }));
}

async function containerEvents(since, until) {
  const filters = JSON.stringify({ type: ["container"], event: ["start", "die", "oom"] });
  const body = await get("/events", { since: seconds(since), until: seconds(until), filters });
  return body.toString().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

// Without a TTY, Docker prefixes each piece of output with an 8-byte header:
// the stream it came from, then the length.
function decodeLogStream(buffer) {
  if (buffer.length === 0 || buffer[0] > 2) return buffer.toString();
  const pieces = [];
  for (let at = 0; at + 8 <= buffer.length; ) {
    const end = at + 8 + buffer.readUInt32BE(at + 4);
    pieces.push(buffer.subarray(at + 8, end));
    at = end;
  }
  return Buffer.concat(pieces).toString();
}

// Error output only; ordinary output (such as nginx's access log) is left out.
async function containerErrorLog(id, since, until, maxLines) {
  const body = await get(`/containers/${id}/logs`, {
    stderr: "1",
    timestamps: "1",
    since: seconds(since),
    until: seconds(until),
    tail: String(maxLines),
  });
  return decodeLogStream(body);
}

module.exports = { listContainers, containerStats, containerEvents, containerErrorLog, decodeLogStream };
