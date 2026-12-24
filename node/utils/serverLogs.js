// Turns container output and Docker events into server_logs rows.
const MAX_MESSAGE_LENGTH = 4000;
// Continues the previous line: indented stack frames, closing brackets.
const CONTINUATION = /^(?:\s|[}\])])/;
// Postgres reports every routine checkpoint; nothing to act on.
const NOISE = /\bLOG:\s+checkpoint /;

function levelOf(message) {
  if (/error|fatal|panic|exception|\[(?:crit|alert|emerg)\]/i.test(message)) return "error";
  if (/warn/i.test(message)) return "warning";
  return "info";
}

function clean(text) {
  return text
    .replace(/\x1b\[[0-9;]*m/g, "") // terminal colours
    .replace(/\0/g, "") // Postgres can't store these
    .replace(/\bclient: [^,\s]+/g, "client: [hidden]"); // nginx: visitors' IP addresses
}

// `text` is Docker's log output with timestamps switched on.
function parseLog(source, text) {
  const entries = [];
  for (const line of text.split("\n")) {
    const match = line.match(/^(\d{4}-\d\d-\d\dT\S+Z) ?(.*)$/);
    if (!match) continue;
    const message = clean(match[2]).trimEnd();
    if (!message) continue;
    const previous = entries[entries.length - 1];
    if (previous && CONTINUATION.test(message)) previous.message += `\n${message}`;
    else entries.push({ logged_at: match[1], source, message });
  }
  return entries
    .filter((e) => !NOISE.test(e.message))
    .map((e) => ({ ...e, level: levelOf(e.message), message: e.message.slice(0, MAX_MESSAGE_LENGTH) }));
}

function describeEvent(event) {
  const { name, exitCode } = event.Actor.Attributes;
  const messages = {
    start: "Container started",
    die: `Container stopped (exit code ${exitCode})`,
    oom: "Container ran out of memory",
  };
  return {
    logged_at: new Date(event.time * 1000).toISOString(),
    source: name,
    level: "event",
    message: messages[event.Action],
  };
}

module.exports = { parseLog, describeEvent };
