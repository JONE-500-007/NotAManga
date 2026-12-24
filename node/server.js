const express = require("express");
const cookieParser = require("cookie-parser");
const pool = require("./db/pool");
const { initSchema } = require("./db/schema");
const authRoutes = require("./routes/auth.routes");
const mangaRoutes = require("./routes/manga.routes");
const categoryRoutes = require("./routes/category.routes");
const usersRoutes = require("./routes/users.routes");
const settingsRoutes = require("./routes/settings.routes");
const tagRoutes = require("./routes/tag.routes");
const listRoutes = require("./routes/list.routes");
const adminRoutes = require("./routes/admin.routes");
const linkSitesRoutes = require("./routes/linkSites.routes");
const announcementRoutes = require("./routes/announcement.routes");
const pageHtmlRoutes = require("./routes/pageHtml.routes");
const sitemapRoutes = require("./routes/sitemap.routes");
const uploadAccessRoutes = require("./routes/uploadAccess.routes");
const statsRoutes = require("./routes/stats.routes");
const serverRoutes = require("./routes/server.routes");
const { apiLimiter } = require("./middleware/rateLimit");
const { toFriendlyError } = require("./utils/friendlyError");
const { startTrafficSync } = require("./utils/trafficStats");

const app = express();
// Exactly one reverse proxy sits in front of this app (nginx — see
// react/nginx.conf, which works out the visitor's address and sends it as the
// only X-Forwarded-For entry). Trusting
// precisely 1 hop (not `true`, which trusts the whole chain including
// headers a client could forge) is what lets express-rate-limit and
// req.ip key off the real visitor instead of nginx's own address.
app.set("trust proxy", 1);
app.use("/api", apiLimiter);
app.use(express.json());
app.use(cookieParser());
// Handles every /uploads/... path — manga/novel (privacy-checked) and
// everything else (avatars, banners, link site icons, static UI icons,
// shipped defaults — no privacy concept). Public files are streamed with
// long cache headers, private ones redirect to a short-lived signed R2 URL.
// See uploadAccess.routes.js.
app.use(uploadAccessRoutes);

app.get("/", async (req, res) => {
  const result = await pool.query("SELECT NOW()");
  res.json(result.rows);
});

app.use("/api/auth", authRoutes);
app.use("/api", mangaRoutes);
app.use("/api", categoryRoutes);
app.use("/api", usersRoutes);
app.use("/api", settingsRoutes);
app.use("/api", tagRoutes);
app.use("/api", listRoutes);
app.use("/api", adminRoutes);
app.use("/api", statsRoutes);
app.use("/api", serverRoutes);
app.use("/api", linkSitesRoutes);
app.use("/api", announcementRoutes);
// Bare (non-/api) paths of the public pages, rendered with their own meta
// tags and status code; see pageHtml.routes.js.
app.use("/", pageHtmlRoutes);
app.use("/", sitemapRoutes);

app.use((err, req, res, next) => {
  console.error(err);
  const { status, message } = toFriendlyError(err);
  res.status(status).json({ error: message });
});

initSchema(pool)
  .then(() => {
    app.listen(3000, () => {
      console.log("Server running on port 3000");
      startTrafficSync();
    });
  })
  .catch((err) => {
    console.error("Failed to initialize schema", err);
    process.exit(1);
  });
