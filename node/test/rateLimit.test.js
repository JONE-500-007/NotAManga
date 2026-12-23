const { serve } = require("./helpers");
const { test } = require("node:test");
const assert = require("node:assert");
const { loginLimiter } = require("../middleware/rateLimit");

test("only failed logins count, separately for each visitor", async (t) => {
  const base = await serve(t, loginLimiter, (req, res) => res.status(req.query.ok ? 200 : 401).end());
  const attempt = async (ip, query = "") =>
    (await fetch(`${base}/${query}`, { headers: { "x-forwarded-for": ip } })).status;

  for (let i = 0; i < 15; i++) assert.equal(await attempt("203.0.113.1", "?ok=1"), 200);
  for (let i = 0; i < 10; i++) assert.equal(await attempt("203.0.113.1"), 401);
  assert.equal(await attempt("203.0.113.1"), 429);
  assert.equal(await attempt("203.0.113.2"), 401);
});
