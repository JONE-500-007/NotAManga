const { test } = require("node:test");
const assert = require("node:assert");
const { classifyUserAgent } = require("../utils/botDetection");

test("bots are named and categorised", () => {
  const cases = [
    ["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "Google", "search"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)", "GPTBot", "ai"],
    ["facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", "Facebook", "preview"],
    ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/120.0.0.0 Safari/537.36", "Headless browser", "script"],
    ["curl/8.5.0", "curl", "script"],
    ["Mozilla/5.0 (compatible; SomethingNewBot/1.0)", "SomethingNewBot", "other"],
    ["Mozilla/5.0 Chrome/145.0.0.0 (compatible; meta-webindexer/1.1 (+https://developers.example/crawler))", "Meta-WebIndexer", "ai"],
    ["Mozilla/5.0 (compatible; Example/1.0; +https://example.com/crawler)", "Example", "other"],
    ["", "No user agent", "script"],
  ];
  for (const [ua, name, category] of cases) assert.deepEqual(classifyUserAgent(ua), { name, category }, ua);
});

test("real browsers aren't taken for bots", () => {
  const people = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Linux; Android 13; CUBOT KINGKONG 9) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 [FBAN/FBIOS;FBAV/440.0]",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari Line/13.20.0",
  ];
  for (const ua of people) assert.equal(classifyUserAgent(ua), null, ua);
});
