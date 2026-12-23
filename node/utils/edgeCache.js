// Public works' images are cached at Cloudflare's edge (see
// routes/uploadAccess.routes.js), so making a work private or deleting a file
// has to evict those copies too — otherwise anyone holding the image URL
// keeps getting it from the edge without the visibility check ever running.
//
// Needs CF_ZONE_ID and CF_PURGE_TOKEN (an API token with only the "Cache
// Purge" permission on this zone). Without them nothing can be evicted, so
// edgeMaxAge() falls back to a short lifetime that bounds the exposure.
const ZONE_ID = process.env.CF_ZONE_ID;
const PURGE_TOKEN = process.env.CF_PURGE_TOKEN;
const SITE_HOST = new URL(process.env.FRONTEND_URL || "http://localhost:5173").host;

const EDGE_MAX_AGE = 30 * 24 * 60 * 60;
const EDGE_MAX_AGE_WITHOUT_PURGE = 60 * 60;

// The free plan allows 5 purge calls a minute with up to 100 prefixes each,
// so purges are collected briefly and sent together.
const FLUSH_DELAY_MS = 1000;
const RETRY_DELAY_MS = 20 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_PREFIXES_PER_CALL = 100;

const canPurge = Boolean(ZONE_ID && PURGE_TOKEN);
const pending = new Map(); // prefix -> attempts so far
let timer = null;

function edgeMaxAge() {
  return canPurge ? EDGE_MAX_AGE : EDGE_MAX_AGE_WITHOUT_PURGE;
}

function scheduleFlush(delay) {
  if (timer) return;
  timer = setTimeout(flush, delay);
  timer.unref?.();
}

async function flush() {
  timer = null;
  const batch = [...pending].slice(0, MAX_PREFIXES_PER_CALL);
  if (batch.length === 0) return;
  batch.forEach(([prefix]) => pending.delete(prefix));

  let failure = null;
  try {
    const response = await fetch(`https://api.cloudflare.com/client/v4/zones/${ZONE_ID}/purge_cache`, {
      method: "POST",
      headers: { Authorization: `Bearer ${PURGE_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: batch.map(([prefix]) => prefix) }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) failure = `HTTP ${response.status}`;
  } catch (err) {
    failure = err.message;
  }

  if (failure) {
    for (const [prefix, attempts] of batch) {
      if (attempts + 1 < MAX_ATTEMPTS) pending.set(prefix, attempts + 1);
      else console.error(`Edge cache purge gave up on ${prefix} (${failure}) — purge it from the Cloudflare dashboard`);
    }
  }
  if (pending.size > 0) scheduleFlush(failure ? RETRY_DELAY_MS : FLUSH_DELAY_MS);
}

// Takes R2 keys or key prefixes ("manga/12/"). A folder must keep its
// trailing slash: Cloudflare matches plain string prefixes, so "manga/12"
// would also evict manga/120.
function purgeUploads(...keys) {
  if (!canPurge) return;
  for (const key of keys) pending.set(`${SITE_HOST}/uploads/${key}`, 0);
  scheduleFlush(FLUSH_DELAY_MS);
}

module.exports = { edgeMaxAge, purgeUploads };
