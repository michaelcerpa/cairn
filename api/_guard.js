/* Shared gate for the two Claude endpoints (api/search.js, api/ask.js).
   Underscore prefix = Vercel does NOT expose this file as an endpoint.

   Two cheap checks run before any paid call to Anthropic:

   1. The request comes from the site itself. Browsers send an Origin header
      (and Sec-Fetch-Site) with a POST; a page on another site, or a script
      that sends neither, gets 403. These headers can be forged, so this only
      stops drive-by use. The hard backstop is the monthly spend limit set on
      the API key's workspace at console.anthropic.com.

   2. A small rate limit per visitor, counted in this instance's memory.
      Vercel runs several instances and recycles them, so the count is
      approximate: it stops a tight loop from one visitor, not a distributed
      one (that is what the spend limit is for). A limited visitor gets 429,
      and the page falls back to its keyword search. */

const ORIGINS = new Set([
  "https://mcerpa.com", "https://www.mcerpa.com",
  "https://cairn-weld.vercel.app", "https://cairn-ai.vercel.app"
]);
const PER_IP = 8, PER_INSTANCE = 60, WINDOW_MS = 60_000;
const seen = new Map();   // ip -> [timestamps within the window]
let all = [];

function fromSite(req) {
  const o = req.headers.origin;
  if (o) return ORIGINS.has(o);
  const site = req.headers["sec-fetch-site"];
  if (site === "same-origin" || site === "same-site") return true;
  try { return ORIGINS.has(new URL(req.headers.referer).origin); } catch { return false; }
}

function limited(req) {
  const now = Date.now(), cut = now - WINDOW_MS;
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()
          || String(req.headers["x-real-ip"] || "") || req.socket?.remoteAddress || "?";
  all = all.filter(t => t > cut);
  const mine = (seen.get(ip) || []).filter(t => t > cut);
  if (all.length >= PER_INSTANCE || mine.length >= PER_IP) { seen.set(ip, mine); return true; }
  mine.push(now); seen.set(ip, mine); all.push(now);
  if (seen.size > 5000) for (const [k, v] of seen) if (!v.some(t => t > cut)) seen.delete(k);
  return false;
}

// true = go ahead; false = a refusal has already been written to res
module.exports = function guard(req, res) {
  if (req.method !== "POST") { res.statusCode = 405; res.json({ error: "POST only" }); return false; }
  if (!fromSite(req)) { res.statusCode = 403; res.json({ error: "forbidden" }); return false; }
  if (limited(req)) { res.statusCode = 429; res.setHeader("Retry-After", "60"); res.json({ error: "slow down" }); return false; }
  return true;
};
