/* =========================================================
   sq-google-reviews Worker v0.4.0
   Reads each client's Google reviews once a day and serves
   them as JSON to the Squarespace plugin.

   One file, no dependencies: paste it into the Cloudflare
   code editor, or deploy it with Wrangler.

   Set these in Cloudflare (Settings), never in this file:
     REVIEWS               KV namespace binding
     CLIENTS               variable, type JSON (see README)
     GOOGLE_CLIENT_ID      secret
     GOOGLE_CLIENT_SECRET  secret
     GOOGLE_REFRESH_TOKEN  secret
     APPROVAL_PASSWORD     secret, for clients with "approval": true

   Addresses:
     /reviews/{client}     the JSON that the plugin reads
                           ?pin=id,id adds older reviews, ?all=1 sends all kept
     /status/{client}      is it working, and if not, why
     /approve/{client}     choose which reviews show (password)
   ---------------------------------------------------------
   1. Settings
   2. Entry points
   3. Public responses
   4. Refresh (keeps the last good data)
   5. Approval: new reviews wait until you tick them
   6. Google sign-in
   7. Google reviews: v1alpha and v4
   8. Helpers
   ========================================================= */

/* ---------- 1. Settings ---------- */
const DAY = 86400;
const SETTINGS = {
  keepDays: 30,          // Google allows 30 days at most for stored reviews
  staleHours: 36,        // older than this: a page visit also starts a refresh
  retryMinutes: 15,      // shortest gap between refreshes that visits start
  browserCacheSeconds: 3600,
  pageSize: 50,          // Google's maximum
  maxReviews: 100,       // newest reviews to send, and to keep unless a client sets "keep"
  maxKeep: 500,          // most that "keep" can ask for (10 calls to Google)
  maxPins: 5,
  timeoutMs: 10000
};

/* ---------- 2. Entry points ---------- */
export default {
  async fetch(request, env, ctx) {
    try {
      return await handle(request, env, ctx);
    } catch (err) {
      console.error("Request failed:", err.message);
      return json({ error: "server_error" }, 500);
    }
  },

  async scheduled(controller, env, ctx) {
    for (const key of Object.keys(readClients(env))) {
      await refresh(key, env); // never throws, so one client can't stop the next
    }
  }
};

/* ---------- 3. Public responses ---------- */
async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/(reviews|status|approve)\/([a-z0-9-]{1,40})\/?$/);
  if (!match) return json({ error: "not_found" }, 404);

  const [, route, key] = match;
  const clients = readClients(env);
  if (!Object.hasOwn(clients, key)) return json({ error: "unknown_client" }, 404);

  if (route === "approve") return approvalPage(request, env, key, clients[key]);

  const cors = corsHeaders(request, clients[key]);
  if (!cors) return json({ error: "site_not_allowed" }, 403, { Vary: "Origin" });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "method_not_allowed" }, 405, cors);

  let data = await env.REVIEWS.get("reviews:" + key, "json");

  if (route === "status") {
    if (!data) {
      await refreshIfDue(key, env);
      data = await env.REVIEWS.get("reviews:" + key, "json");
    }
    const sorted = data ? await sortReviews(data, clients[key], key, env) : null;
    return json(statusOf(data, sorted, await env.REVIEWS.get("status:" + key, "json")), 200, cors);
  }

  if (!data) {
    // First visit after setup: get the reviews now.
    data = await refreshIfDue(key, env);
    if (!data) return json({ error: "not_ready" }, 503, cors);
  } else if (ageHours(data.fetchedAt) > SETTINGS.keepDays * 24) {
    // KV removes old data by itself. This is a second check.
    return json({ error: "not_ready" }, 503, cors);
  } else if (ageHours(data.fetchedAt) > SETTINGS.staleHours) {
    // Serve what we have and catch up in the background.
    ctx.waitUntil(refreshIfDue(key, env));
  }

  const { shown } = await sortReviews(data, clients[key], key, env);
  return json({ ...data, reviews: pickReviews(shown, url.searchParams) }, 200, { ...cors, "Cache-Control": "public, max-age=" + SETTINGS.browserCacheSeconds });
}

// The newest reviews, plus older ones that the page has pinned.
function pickReviews(shown, params) {
  if (params.get("all") === "1") return shown;
  const pins = (params.get("pin") || "").split(",").slice(0, SETTINGS.maxPins);
  return shown.filter((r, i) => i < SETTINGS.maxReviews || pins.includes(r.id));
}

function statusOf(data, sorted, status) {
  return {
    working: !!data && (!status || !status.error || status.error === "in_progress"),
    reviewsShown: sorted ? sorted.shown.length : 0,
    reviewsWaiting: sorted ? sorted.waiting.length : 0,
    rating: data ? data.business.rating : null,
    reviewCount: data ? data.business.reviewCount : null,
    lastGoodRefresh: data ? data.fetchedAt : null,
    lastTry: status ? status.at : null,
    problem: status && status.error ? status.error : null,
    fix: status && status.error ? FIXES[status.error] || "Look at the Worker's logs in Cloudflare." : null
  };
}

const FIXES = {
  missing_secret: "Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN as secrets.",
  google_sign_in: "The refresh token or the OAuth client is not valid. Make a new refresh token.",
  google_403: "The Google account is not a Manager on this profile, the API is off, or Google has not approved the project yet.",
  google_404: "Google does not know this location ID, or the API is not open to the project.",
  google_429: "No Google quota. A quota of 0 means the project is not approved yet.",
  in_progress: "A refresh is running. Open this page again in a minute.",
  google_unreachable: "Google did not answer. The next refresh tries again.",
  empty_answer: "Google returned no reviews. Check that the profile is verified. The last good reviews stay up.",
  bad_config: "Check this client's location (digits only) in CLIENTS. API v4 also needs its account number."
};

function corsHeaders(request, client) {
  const origin = request.headers.get("Origin");
  const headers = { Vary: "Origin" };
  if (!origin) return headers; // opened directly in a browser tab
  if (!(client.origins || []).includes(origin)) return null;
  headers["Access-Control-Allow-Origin"] = origin;
  headers["Access-Control-Allow-Methods"] = "GET, HEAD, OPTIONS";
  headers["Access-Control-Max-Age"] = "86400";
  return headers;
}

/* ---------- 4. Refresh (keeps the last good data) ---------- */
async function refreshIfDue(key, env) {
  const status = await env.REVIEWS.get("status:" + key, "json");
  if (status && ageHours(status.at) * 60 < SETTINGS.retryMinutes) return null;
  return refresh(key, env);
}

// Returns the new data, or null. Never throws and never removes good data.
async function refresh(key, env) {
  const at = new Date().toISOString();
  let error = null;
  let data = null;

  try {
    // Claim this try first, so that many visits at once start one refresh.
    await env.REVIEWS.put("status:" + key, JSON.stringify({ at, error: "in_progress" }));

    const client = readClients(env)[key];
    if (!/^\d+$/.test(String(client.location || ""))) throw new GoogleError("bad_config", "location is not a number");

    const token = await accessToken(env);
    const found = client.api === "v4" ? await readV4(client, token) : await readV1(client, token);
    const reviews = hideReviews(found.reviews, client.hide);

    // Google answers an unverified profile with "0 reviews" and no error.
    if (!found.reviews.length || !found.rating) throw new GoogleError("empty_answer", "Google returned no reviews");

    data = {
      version: 1,
      source: "google-business-profile",
      fetchedAt: at,
      business: {
        key,
        name: client.name || key,
        rating: found.rating,
        reviewCount: found.reviewCount,
        reviewsUrl: httpsOrNull(client.reviewsUrl),
        writeReviewUrl: httpsOrNull(client.writeReviewUrl)
      },
      reviews
    };
    await env.REVIEWS.put("reviews:" + key, JSON.stringify(data), { expirationTtl: SETTINGS.keepDays * DAY });
  } catch (err) {
    data = null;
    error = err instanceof GoogleError ? err.code : "unexpected";
    console.error("Refresh failed for " + key + ": " + error + ": " + err.message);
  }

  try {
    await env.REVIEWS.put("status:" + key, JSON.stringify({ at, error }));
  } catch (err) {
    console.error("Could not save the status for " + key + ": " + err.message);
  }
  return data;
}

// For a reviewer who asks to be taken off the site.
function hideReviews(reviews, hide) {
  return Array.isArray(hide) && hide.length ? reviews.filter((r) => !hide.includes(r.id)) : reviews;
}

/* ---------- 5. Approval: new reviews wait until you tick them ---------- */

// Every public answer goes through here, so a waiting review never leaves the Worker.
async function sortReviews(data, client, key, env) {
  if (!client.approval) return { shown: data.reviews, waiting: [], off: [] };
  const choices = (await env.REVIEWS.get("approvals:" + key, "json")) || {};
  return sortByChoice(data.reviews, choices);
}

// A choice holds for the words and stars you saw. An edited review waits again.
async function sortByChoice(reviews, choices) {
  const sorted = { shown: [], waiting: [], off: [] };
  for (const r of reviews) {
    const choice = Object.hasOwn(choices, r.id) ? choices[r.id] : null;
    if (!choice || choice.seen !== (await fingerprint(r))) sorted.waiting.push(r);
    else if (choice.show === true) sorted.shown.push(r);
    else sorted.off.push(r);
  }
  return sorted;
}

async function fingerprint(r) {
  return (await sha256(r.rating + "|" + r.text)).slice(0, 16);
}

async function approvalPage(request, env, key, client) {
  if (!client.approval) return html("Approval is off", "<p>Add <code>\"approval\": true</code> to this client in CLIENTS.</p>", 404);
  if (!env.APPROVAL_PASSWORD) return html("No password yet", "<p>Add APPROVAL_PASSWORD as a secret in Cloudflare. Until then, new reviews stay off the site.</p>", 503);
  if (!(await passwordIsRight(request, env))) {
    return html("Password needed", "<p>Reload this page and enter the password. The user name can be anything.</p>", 401, { "WWW-Authenticate": 'Basic realm="Review approval", charset="UTF-8"' });
  }
  if (!["GET", "HEAD", "POST"].includes(request.method)) return html("Not allowed", "", 405);

  const data = (await env.REVIEWS.get("reviews:" + key, "json")) || (await refreshIfDue(key, env));
  if (!data) return html("No reviews yet", "<p>Open /status/" + key + " to see why.</p>", 503);

  let choices = (await env.REVIEWS.get("approvals:" + key, "json")) || {};
  let saved = false;
  if (request.method === "POST") {
    // The browser sends the password by itself, so accept a form from this page only.
    if (request.headers.get("Origin") !== new URL(request.url).origin) return html("Not allowed", "", 403);
    choices = readChoices(await request.formData(), data.reviews, choices);
    await env.REVIEWS.put("approvals:" + key, JSON.stringify(choices));
    saved = true;
  }
  return html("Reviews for " + (client.name || key), await approvalForm(await sortByChoice(data.reviews, choices), saved));
}

// "seen" holds the fingerprint of the review as the page showed it.
function readChoices(form, reviews, before) {
  const known = new Set(reviews.map((r) => r.id));
  const ticked = new Set(form.getAll("show"));
  const choices = { ...before };
  for (const value of form.getAll("seen")) {
    const seen = String(value).slice(0, 16);
    const id = String(value).slice(17);
    if (known.has(id)) choices[id] = { show: ticked.has(id), seen };
  }
  return choices;
}

async function passwordIsRight(request, env) {
  const match = (request.headers.get("Authorization") || "").match(/^Basic ([A-Za-z0-9+/=]+)$/i);
  if (!match) return false;
  let given;
  try {
    given = new TextDecoder().decode(Uint8Array.from(atob(match[1]), (c) => c.charCodeAt(0)));
  } catch {
    return false;
  }
  // Compare hashes, so that the time it takes says nothing about the password.
  return (await sha256(given.slice(given.indexOf(":") + 1))) === (await sha256(env.APPROVAL_PASSWORD));
}

async function approvalForm(sorted, saved) {
  const group = async (title, list, ticked) => {
    if (!list.length) return "";
    const cards = await Promise.all(list.map((r) => approvalCard(r, ticked)));
    return "<h2>" + title + " (" + list.length + ")</h2>" + cards.join("");
  };
  return (saved ? '<p class="saved" role="status">Saved. The site shows the change within about an hour.</p>' : "") +
    "<p>Tick the reviews to show on the site. Reviews that you leave unticked stay off.</p>" +
    '<form method="post">' +
    (await group("New, waiting for you", sorted.waiting, false)) +
    (await group("On the site", sorted.shown, true)) +
    (await group("Off the site", sorted.off, false)) +
    '<div class="bar"><button type="submit">Save</button></div></form>';
}

async function approvalCard(r, ticked) {
  const date = r.createTime ? r.createTime.slice(0, 10) : "";
  return '<label class="card"><input type="checkbox" name="show" value="' + escapeHtml(r.id) + '"' + (ticked ? " checked" : "") + ">" +
    '<input type="hidden" name="seen" value="' + (await fingerprint(r)) + " " + escapeHtml(r.id) + '">' +
    "<span><strong>" + escapeHtml(r.author.name) + "</strong> <small>" + r.rating + (r.rating === 1 ? " star" : " stars") + (date ? ", " + escapeHtml(date) : "") + "</small>" +
    '<span class="text">' + escapeHtml(r.text) + "</span></span></label>";
}

const PAGE_CSS = `
  body {
    max-width: 720px;
    margin: 0 auto;
    padding: 32px 20px 0;
    font: 16px/1.5 system-ui, sans-serif;
    color: #1d1d1f;
    background: #fff;
  }
  h1 {
    margin: 0 0 8px;
    font-size: 28px;
    line-height: 1.2;
  }
  h2 {
    margin: 32px 0 12px;
    font-size: 18px;
  }
  .card {
    display: flex;
    gap: 14px;
    margin-bottom: 10px;
    padding: 16px;
    border: 1px solid #d5d5da;
    border-radius: 10px;
    cursor: pointer;
  }
  .card:has(input:checked) {
    border-color: #1a7f4b;
    background: #f2faf5;
  }
  .card input {
    flex: none;
    width: 20px;
    height: 20px;
    margin: 2px 0 0;
    accent-color: #1a7f4b;
  }
  .text {
    display: block;
    margin-top: 4px;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  small {
    color: #5f5f66;
  }
  .saved {
    padding: 10px 14px;
    border-radius: 8px;
    background: #e3f4ea;
  }
  .bar {
    position: sticky;
    bottom: 0;
    padding: 16px 0;
    background: #fff;
  }
  button {
    width: 100%;
    padding: 14px;
    border: 0;
    border-radius: 10px;
    font: inherit;
    font-weight: 600;
    color: #fff;
    background: #1d1d1f;
    cursor: pointer;
  }
`;

function html(title, body, status, headers) {
  return new Response(
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex"><title>' + escapeHtml(title) + "</title><style>" + PAGE_CSS + "</style></head><body><h1>" + escapeHtml(title) + "</h1>" + body + "</body></html>",
    {
      status: status || 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        "X-Content-Type-Options": "nosniff",
        ...headers
      }
    }
  );
}

/* ---------- 6. Google sign-in ---------- */
async function accessToken(env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REFRESH_TOKEN) {
    throw new GoogleError("missing_secret", "a Google secret is not set");
  }
  const res = await call("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN,
      grant_type: "refresh_token"
    })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new GoogleError("google_sign_in", (body.error || "HTTP " + res.status));
  return body.access_token;
}

/* ---------- 7. Google reviews: v1alpha and v4 ---------- */

// Business Profile Reviews API, launched December 8, 2026. Alpha: it can change.
async function readV1(client, token) {
  const base = "https://businessprofilereviews.googleapis.com/v1alpha/locations/" + client.location;
  const summary = await googleGet(base + "/reviewSummary", token);
  const raw = await allPages(base + "/reviews", token, keepCount(client));
  return {
    rating: summary.averageRating || 0,
    reviewCount: summary.reviewCount || 0,
    reviews: raw.items.map(fromV1).filter(isUsable)
  };
}

// Google My Business API v4, the older API. Set "api": "v4" on a client to use it.
async function readV4(client, token) {
  if (!/^\d+$/.test(String(client.account || ""))) throw new GoogleError("bad_config", "v4 needs an account number");
  const url = "https://mybusiness.googleapis.com/v4/accounts/" + client.account + "/locations/" + client.location + "/reviews";
  const raw = await allPages(url, token, keepCount(client));
  return {
    rating: Math.round((raw.first.averageRating || 0) * 10) / 10,
    reviewCount: raw.first.totalReviewCount || 0,
    reviews: raw.items.map(fromV4).filter(isUsable)
  };
}

function keepCount(client) {
  const keep = Math.round(Number(client.keep)) || SETTINGS.maxReviews;
  return Math.max(SETTINGS.maxReviews, Math.min(SETTINGS.maxKeep, keep));
}

async function allPages(url, token, limit) {
  const items = [];
  let first = null;
  let pageToken = "";
  do {
    const page = await googleGet(url + "?pageSize=" + SETTINGS.pageSize + (pageToken ? "&pageToken=" + encodeURIComponent(pageToken) : ""), token);
    first = first || page;
    items.push(...(page.reviews || []));
    pageToken = page.nextPageToken || "";
  } while (pageToken && items.length < limit);
  return { first, items: items.slice(0, limit) };
}

function fromV1(r) {
  const who = r.reviewer || {};
  const reply = r.reviewReply;
  const replyIsPublic = reply && reply.comment && reply.reviewReplyState !== "PENDING" && reply.reviewReplyState !== "REJECTED";
  return review(r, r.starRating, who.displayName, who.profilePhotoUri, false, replyIsPublic ? reply : null);
}

const STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

function fromV4(r) {
  const who = r.reviewer || {};
  const reply = r.reviewReply && r.reviewReply.comment ? r.reviewReply : null;
  return review(r, STARS[r.starRating], who.displayName, who.profilePhotoUrl, !!who.isAnonymous, reply);
}

// The shape that the plugin reads. Review words stay exactly as Google sent them.
function review(r, stars, name, photo, anonymous, reply) {
  return {
    id: r.reviewId || String(r.name || "").split("/").pop(),
    rating: Number(stars) || 0,
    text: r.comment || "",
    createTime: r.createTime || null,
    updateTime: r.updateTime || null,
    translated: false,
    reviewUrl: null,
    author: { name: name || "Google user", profileUrl: null, photoUrl: httpsOrNull(photo), anonymous },
    reply: reply ? { text: reply.comment, updateTime: reply.updateTime || null } : null
  };
}

// Star-only reviews count in the rating but have no text to show.
function isUsable(r) {
  return r.id && r.rating >= 1 && r.rating <= 5 && r.text.trim() !== "";
}

/* ---------- 8. Helpers ---------- */
class GoogleError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function googleGet(url, token) {
  const res = await call(url, { headers: { Authorization: "Bearer " + token } });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new GoogleError("google_" + res.status, body.slice(0, 500));
  }
  return res.json();
}

// One more try when Google is busy or does not answer.
async function call(url, options, isRetry) {
  let res = null;
  try {
    res = await fetch(url, { ...options, signal: AbortSignal.timeout(SETTINGS.timeoutMs) });
  } catch (err) {
    if (isRetry) throw new GoogleError("google_unreachable", err.message);
  }
  if (res && res.status < 500) return res;
  if (isRetry) return res;
  await new Promise((done) => setTimeout(done, 1000));
  return call(url, options, true);
}

function readClients(env) {
  const raw = env.CLIENTS;
  const clients = typeof raw === "string" ? JSON.parse(raw) : raw;
  return clients && typeof clients === "object" ? clients : {};
}

async function sha256(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
}

function httpsOrNull(value) {
  return typeof value === "string" && value.startsWith("https://") ? value : null;
}

function ageHours(iso) {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? Infinity : (Date.now() - t) / 3600000;
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers }
  });
}
