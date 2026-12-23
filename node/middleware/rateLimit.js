const rateLimit = require("express-rate-limit");

// Applied per-IP to the auth endpoints that are reachable without a session
// and either check a secret (login) or trigger an outbound email
// (register/forgot-password/send-verification). Without this an attacker
// can brute-force passwords, or repeatedly spam a victim's inbox / burn
// through the Resend quota, at unlimited speed.
function makeLimiter(windowMs, max, options = {}) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many attempts. Please try again later." },
    ...options,
  });
}

// Only failed attempts count: mobile carriers put many readers behind one IP,
// and their successful logins shouldn't use up each other's allowance.
const loginLimiter = makeLimiter(15 * 60 * 1000, 10, { skipSuccessfulRequests: true });
const registerLimiter = makeLimiter(60 * 60 * 1000, 10);
const forgotPasswordLimiter = makeLimiter(15 * 60 * 1000, 5);
const sendVerificationLimiter = makeLimiter(15 * 60 * 1000, 5);

// Blanket ceiling for /api. Opening a page takes roughly 5 calls, so this is
// about 200 page views a minute from one IP — room for a carrier's worth of
// readers sharing an address, while still stopping a script in a loop. Images
// (/uploads) aren't counted.
const apiLimiter = makeLimiter(60 * 1000, 1000, {
  message: { error: "Too many requests. Please slow down." },
});

module.exports = { apiLimiter, loginLimiter, registerLimiter, forgotPasswordLimiter, sendVerificationLimiter };
