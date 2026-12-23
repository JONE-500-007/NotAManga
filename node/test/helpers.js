// Stands in for Postgres and R2 so the routes can be tested on their own: no
// database, bucket, email or Cloudflare account is touched.
process.env.JWT_SECRET ||= "test-secret-test-secret-test-secret";
process.env.FRONTEND_URL = "https://www.example.test";
process.env.R2_ENDPOINT = "http://127.0.0.1:1";
process.env.R2_BUCKET_NAME = "test";
process.env.R2_ACCESS_KEY_ID = "test";
process.env.R2_SECRET_ACCESS_KEY = "test";

const express = require("express");
const cookieParser = require("cookie-parser");
const pool = require("../db/pool");

// answer(sql, params) returns the rows for one query.
function stubDatabase(answer) {
  pool.query = async (sql, params) => ({ rows: answer(sql, params) || [] });
}

async function serve(t, ...middleware) {
  const app = express();
  app.set("trust proxy", 1);
  app.use(cookieParser());
  middleware.forEach((m) => app.use(m));
  const server = app.listen(0);
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

module.exports = { stubDatabase, serve };
