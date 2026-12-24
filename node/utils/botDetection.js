// Recognises bots by the User-Agent they send. That's the only bot signal
// Cloudflare exposes on every plan, and it only catches bots that announce
// themselves: one pretending to be Chrome is counted as a person.
//
// Order matters: the first match wins, so specific names come before the
// catch-all patterns at the bottom.
const KNOWN_BOTS = [
  // AI crawlers and assistants
  [/GPTBot/i, "GPTBot", "ai"],
  [/ChatGPT-User/i, "ChatGPT-User", "ai"],
  [/OAI-SearchBot/i, "OAI-SearchBot", "ai"],
  [/ClaudeBot|Claude-User|Claude-SearchBot|anthropic-ai/i, "ClaudeBot", "ai"],
  [/PerplexityBot|Perplexity-User/i, "PerplexityBot", "ai"],
  [/Bytespider/i, "Bytespider", "ai"],
  [/CCBot/i, "CCBot", "ai"],
  [/meta-external(?:agent|fetcher)/i, "Meta-ExternalAgent", "ai"],
  [/meta-webindexer/i, "Meta-WebIndexer", "ai"],
  [/Amazonbot/i, "Amazonbot", "ai"],

  // Search engines
  [/Googlebot|Google-InspectionTool|GoogleOther|Storebot-Google|AdsBot-Google|Mediapartners-Google|APIs-Google/i, "Google", "search"],
  [/bingbot|BingPreview|adidxbot/i, "Bing", "search"],
  [/YandexBot|YandexImages|YandexMobileBot/i, "Yandex", "search"],
  [/Baiduspider/i, "Baidu", "search"],
  [/DuckDuckBot|DuckAssistBot/i, "DuckDuckGo", "search"],
  [/Applebot/i, "Applebot", "search"],
  [/PetalBot/i, "PetalBot", "search"],
  [/Yahoo! Slurp/i, "Yahoo", "search"],
  [/SeznamBot/i, "Seznam", "search"],

  // Link previews. Facebook's and LINE's in-app browsers are real people and
  // use different names (FBAN/FBAV, Line/), so they aren't matched here.
  [/facebookexternalhit|facebookcatalog/i, "Facebook", "preview"],
  [/Twitterbot/i, "Twitter/X", "preview"],
  [/Discordbot/i, "Discord", "preview"],
  [/TelegramBot/i, "Telegram", "preview"],
  [/Slackbot|Slack-ImgProxy/i, "Slack", "preview"],
  [/LinkedInBot/i, "LinkedIn", "preview"],
  [/^WhatsApp\//i, "WhatsApp", "preview"],
  [/line-poker/i, "LINE", "preview"],

  // SEO crawlers
  [/AhrefsBot|AhrefsSiteAudit/i, "Ahrefs", "seo"],
  [/SemrushBot|SiteAuditBot/i, "Semrush", "seo"],
  [/MJ12bot/i, "Majestic", "seo"],
  [/DotBot|rogerbot/i, "Moz", "seo"],
  [/DataForSeoBot/i, "DataForSEO", "seo"],

  // Uptime checks
  [/UptimeRobot/i, "UptimeRobot", "monitor"],
  [/Pingdom/i, "Pingdom", "monitor"],
  [/StatusCake/i, "StatusCake", "monitor"],
  [/Cloudflare-(?:Healthchecks|Traffic-Manager)/i, "Cloudflare health check", "monitor"],

  // Scripts, HTTP libraries, scanners and automated browsers
  [/HeadlessChrome|PhantomJS|Puppeteer|Playwright|Selenium/i, "Headless browser", "script"],
  [/python-requests|python-urllib|aiohttp|python-httpx|Scrapy/i, "Python", "script"],
  [/^curl\//i, "curl", "script"],
  [/^Wget\//i, "Wget", "script"],
  [/Go-http-client/i, "Go", "script"],
  [/^(?:node|undici|node-fetch|axios|got)\b/i, "Node.js", "script"],
  [/^(?:okhttp|Java|Apache-HttpClient)\b/i, "Java", "script"],
  [/libwww-perl/i, "Perl", "script"],
  [/zgrab|masscan|Nmap|CensysInspect|Nuclei|sqlmap|Nikto/i, "Security scanner", "script"],
];

const GENERIC_BOT = /[\w.-]*(?:bot|crawler|spider|scraper)\b/i;
// CUBOT is an Android phone brand, not a bot.
const NOT_A_BOT = /\bcubot\b/gi;
const MAX_NAME_LENGTH = 40;
const MAX_UA_LENGTH = 512;

// Returns { name, category } for a bot, or null for what looks like a person.
function classifyUserAgent(userAgent) {
  const ua = (userAgent || "").trim().slice(0, MAX_UA_LENGTH);
  // Every real browser sends one.
  if (!ua) return { name: "No user agent", category: "script" };

  for (const [pattern, name, category] of KNOWN_BOTS) {
    if (pattern.test(ua)) return { name, category };
  }
  const text = ua.replace(NOT_A_BOT, "");
  if (!GENERIC_BOT.test(text)) return null;
  // Often only the info link says "bot" or "crawler", which makes a poor name:
  // "(compatible; Example/1.0; +https://example.com/crawler)" is "Example".
  const name = text.replace(/https?:\S*/gi, "").match(GENERIC_BOT)?.[0] || text.match(/compatible; ?([\w.-]+)/i)?.[1];
  return { name: (name || "Unnamed bot").slice(0, MAX_NAME_LENGTH), category: "other" };
}

module.exports = { classifyUserAgent };
