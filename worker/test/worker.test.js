// Run with: npm test (Node 20 or later). No network: Google's answers are made up here.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

const SITE = "https://www.example-client.com";
const realFetch = globalThis.fetch;
const realError = console.error;
let google; // what the fake Google answers
let calls;

function fakeKV() {
  const store = new Map();
  const options = new Map();
  return {
    store, options,
    async get(key, type) {
      const v = store.get(key);
      return v === undefined ? null : type === "json" ? JSON.parse(v) : v;
    },
    async put(key, value, opt) { store.set(key, value); options.set(key, opt); }
  };
}

function makeEnv(client) {
  return {
    REVIEWS: fakeKV(),
    CLIENTS: { acme: { name: "Acme", location: "123", origins: [SITE], reviewsUrl: "https://maps.example/acme", ...client } },
    GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret", GOOGLE_REFRESH_TOKEN: "refresh"
  };
}

const v1Review = (n, extra) => ({
  name: "locations/123/reviews/r" + n, reviewId: "r" + n, starRating: 5, comment: "Review " + n,
  createTime: "2026-12-0" + ((n % 9) + 1) + "T10:00:00Z", updateTime: "2026-12-09T10:00:00Z",
  reviewer: { displayName: "Person " + n, profilePhotoUri: "https://lh3.googleusercontent.com/p" + n }, ...extra
});

function ctx() {
  const jobs = [];
  return { waitUntil: (p) => jobs.push(p), done: () => Promise.all(jobs) };
}
const get = (env, path, headers, c = ctx(), method = "GET") => worker.fetch(new Request("https://w.dev" + path, { method, headers }), env, c);
const cron = (env) => worker.scheduled({}, env, ctx());

beforeEach(() => {
  calls = [];
  google = {
    token: () => Response.json({ access_token: "tok" }),
    summary: () => Response.json({ averageRating: 4.9, reviewCount: 323 }),
    reviews: () => Response.json({ reviews: [v1Review(1), v1Review(2)], totalSize: 2 }),
    v4: () => Response.json({})
  };
  console.error = () => {};
  globalThis.fetch = async (url, opt) => {
    calls.push({ url: String(url), opt });
    const u = new URL(url);
    if (u.host === "oauth2.googleapis.com") return google.token(u, opt);
    if (u.host === "mybusiness.googleapis.com") return google.v4(u, opt);
    if (u.pathname.endsWith("/reviewSummary")) return google.summary(u, opt);
    return google.reviews(u, opt);
  };
});
afterEach(() => { globalThis.fetch = realFetch; console.error = realError; });

test("daily run saves reviews in the plugin's shape, for 30 days", async () => {
  const env = makeEnv();
  await cron(env);
  const res = await get(env, "/reviews/acme", { Origin: SITE });
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.equal(d.source, "google-business-profile");
  assert.deepEqual([d.business.rating, d.business.reviewCount, d.business.reviewsUrl, d.business.writeReviewUrl], [4.9, 323, "https://maps.example/acme", null]);
  assert.deepEqual(d.reviews[0], {
    id: "r1", rating: 5, text: "Review 1", createTime: "2026-12-02T10:00:00Z", updateTime: "2026-12-09T10:00:00Z", translated: false, reviewUrl: null,
    author: { name: "Person 1", profileUrl: null, photoUrl: "https://lh3.googleusercontent.com/p1", anonymous: false }, reply: null
  });
  assert.equal(env.REVIEWS.options.get("reviews:acme").expirationTtl, 30 * 86400);
});

test("only the client's own sites may read the reviews", async () => {
  const env = makeEnv();
  await cron(env);
  const ok = await get(env, "/reviews/acme", { Origin: SITE });
  assert.equal(ok.headers.get("Access-Control-Allow-Origin"), SITE);
  assert.equal(ok.headers.get("Vary"), "Origin");
  const bad = await get(env, "/reviews/acme", { Origin: "https://other.com" });
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal((await get(env, "/reviews/acme", { Origin: SITE }, ctx(), "OPTIONS")).status, 204);
  assert.equal((await get(env, "/reviews/acme", { Origin: SITE }, ctx(), "POST")).status, 405);
});

for (const [name, change, code] of [
  ["a 403 from Google", () => { google.reviews = () => new Response("no", { status: 403 }); }, "google_403"],
  ["a 404 on the summary", () => { google.summary = () => new Response("no", { status: 404 }); }, "google_404"],
  ["quota 0", () => { google.reviews = () => new Response("no", { status: 429 }); }, "google_429"],
  ["an expired sign-in", () => { google.token = () => Response.json({ error: "invalid_grant" }, { status: 400 }); }, "google_sign_in"],
  ["an empty answer with no error", () => { google.reviews = () => Response.json({}); google.summary = () => Response.json({}); }, "empty_answer"],
  ["broken JSON", () => { google.reviews = () => new Response("<html>"); }, "unexpected"]
]) {
  test("keeps the last good reviews after " + name, async () => {
    const env = makeEnv();
    await cron(env);
    const before = env.REVIEWS.store.get("reviews:acme");
    change();
    await cron(env);
    assert.equal(env.REVIEWS.store.get("reviews:acme"), before);
    assert.equal((await get(env, "/reviews/acme", { Origin: SITE })).status, 200);
    const s = await (await get(env, "/status/acme")).json();
    assert.deepEqual([s.working, s.problem, s.reviewsShown], [false, code, 2]);
    assert.ok(s.fix);
  });
}

test("a server error or no answer gets one more try", async () => {
  const env = makeEnv();
  let n = 0;
  google.summary = () => { n++; if (n === 1) throw new Error("timeout"); return Response.json({ averageRating: 4.9, reviewCount: 323 }); };
  await cron(env);
  assert.equal(n, 2);
  assert.ok(env.REVIEWS.store.has("reviews:acme"));
});

test("one client's error does not stop the next client", async () => {
  const env = makeEnv();
  env.CLIENTS = { bad: { location: "", origins: [] }, acme: env.CLIENTS.acme };
  await cron(env);
  assert.ok(env.REVIEWS.store.has("reviews:acme"));
  assert.equal(JSON.parse(env.REVIEWS.store.get("status:bad")).error, "bad_config");
});

test("the first visit gets the reviews; repeated visits do not flood Google", async () => {
  const env = makeEnv();
  assert.equal((await get(env, "/reviews/acme", { Origin: SITE })).status, 200);
  const env2 = makeEnv();
  google.reviews = () => new Response("no", { status: 403 });
  assert.equal((await get(env2, "/reviews/acme", { Origin: SITE })).status, 503);
  const used = calls.length;
  assert.equal((await get(env2, "/reviews/acme", { Origin: SITE })).status, 503);
  assert.equal(calls.length, used);
});

test("old data is served at once and refreshed in the background", async () => {
  const env = makeEnv();
  await cron(env);
  const old = JSON.parse(env.REVIEWS.store.get("reviews:acme"));
  old.fetchedAt = new Date(Date.now() - 40 * 3600e3).toISOString();
  env.REVIEWS.store.set("reviews:acme", JSON.stringify(old));
  env.REVIEWS.store.set("status:acme", JSON.stringify({ at: old.fetchedAt, error: null }));
  const c = ctx();
  assert.equal((await (await get(env, "/reviews/acme", {}, c)).json()).fetchedAt, old.fetchedAt);
  await c.done();
  assert.notEqual(JSON.parse(env.REVIEWS.store.get("reviews:acme")).fetchedAt, old.fetchedAt);
});

test("data older than 30 days is never served", async () => {
  const env = makeEnv();
  await cron(env);
  const old = JSON.parse(env.REVIEWS.store.get("reviews:acme"));
  old.fetchedAt = new Date(Date.now() - 31 * 86400e3).toISOString();
  env.REVIEWS.store.set("reviews:acme", JSON.stringify(old));
  assert.equal((await get(env, "/reviews/acme")).status, 503);
});

test("reads further pages and stops at 100 reviews", async () => {
  const env = makeEnv();
  google.reviews = (u) => {
    const p = Number(u.searchParams.get("pageToken") || 0);
    return Response.json({ reviews: Array.from({ length: 50 }, (_, i) => v1Review(p * 50 + i)), nextPageToken: String(p + 1) });
  };
  await cron(env);
  assert.equal(JSON.parse(env.REVIEWS.store.get("reviews:acme")).reviews.length, 100);
  assert.equal(calls.filter((c) => c.url.includes("/reviews?")).length, 2);
});

// 340 reviews on Google, 50 on each page
const manyReviews = (u) => {
  const p = Number(u.searchParams.get("pageToken") || 0);
  const reviews = Array.from({ length: p === 6 ? 40 : 50 }, (_, i) => v1Review(p * 50 + i));
  return Response.json({ reviews, nextPageToken: p < 6 ? String(p + 1) : "" });
};
const sentIds = async (res) => (await res.json()).reviews.map((r) => r.id);

test("keep: older reviews are saved, and sent only when a page pins them", async () => {
  const env = makeEnv({ keep: 500, hide: ["r300"] });
  google.reviews = manyReviews;
  await cron(env);
  assert.equal(calls.filter((c) => c.url.includes("/reviews?")).length, 7);

  const plain = await sentIds(await get(env, "/reviews/acme", { Origin: SITE }));
  assert.equal(plain.length, 100);
  assert.ok(!plain.includes("r250"));

  const pinned = await sentIds(await get(env, "/reviews/acme?pin=r250,r3,r300,nope", { Origin: SITE }));
  assert.equal(pinned.length, 101); // r3 is among the newest, r300 is hidden, "nope" does not exist
  assert.equal(pinned.at(-1), "r250");

  const six = await sentIds(await get(env, "/reviews/acme?pin=r201,r202,r203,r204,r205,r206", { Origin: SITE }));
  assert.equal(six.length, 105);
  assert.equal((await sentIds(await get(env, "/reviews/acme?all=1", { Origin: SITE }))).length, 339);
});

test("keep: stays between 100 and 500, and a wrong value means 100", async () => {
  for (const [keep, saved] of [[undefined, 100], ["many", 100], [20, 100], [150, 150], [9999, 340]]) {
    const env = makeEnv({ keep });
    google.reviews = manyReviews;
    await cron(env);
    assert.equal(JSON.parse(env.REVIEWS.store.get("reviews:acme")).reviews.length, saved);
  }
});

test("approval: a pinned review that waits, or all=1, never sends a waiting review", async () => {
  const env = { ...makeEnv({ approval: true }), APPROVAL_PASSWORD: "pw" };
  await cron(env);
  assert.deepEqual(await sentIds(await get(env, "/reviews/acme?pin=r1", { Origin: SITE })), []);
  assert.deepEqual(await sentIds(await get(env, "/reviews/acme?all=1", { Origin: SITE })), []);
});

test("skips star-only reviews, hidden reviews and replies that are not public", async () => {
  const env = makeEnv({ hide: ["r3"] });
  google.reviews = () => Response.json({ reviews: [
    v1Review(1, { comment: "" }),
    v1Review(2, { reviewReply: { comment: "Draft", reviewReplyState: "PENDING" } }),
    v1Review(3),
    v1Review(4, { reviewReply: { comment: "Thanks", updateTime: "2026-12-10T00:00:00Z", reviewReplyState: "APPROVED" } })
  ] });
  await cron(env);
  const { reviews } = JSON.parse(env.REVIEWS.store.get("reviews:acme"));
  assert.deepEqual(reviews.map((r) => r.id), ["r2", "r4"]);
  assert.equal(reviews[0].reply, null);
  assert.equal(reviews[1].reply.text, "Thanks");
});

test("API v4 gives the same shape", async () => {
  const env = makeEnv({ api: "v4", account: "77" });
  google.v4 = (u) => {
    assert.equal(u.pathname, "/v4/accounts/77/locations/123/reviews");
    return Response.json({ averageRating: 4.857, totalReviewCount: 40, reviews: [
      { reviewId: "a", starRating: "FOUR", comment: "Good", createTime: "2026-12-01T00:00:00Z", reviewer: { displayName: "Ana", profilePhotoUrl: "https://lh3.googleusercontent.com/a", isAnonymous: false }, reviewReply: { comment: "Thank you" } }
    ] });
  };
  await cron(env);
  const d = JSON.parse(env.REVIEWS.store.get("reviews:acme"));
  assert.deepEqual([d.business.rating, d.business.reviewCount, d.reviews[0].rating, d.reviews[0].reply.text], [4.9, 40, 4, "Thank you"]);
});

test("unknown clients and addresses give 404, CLIENTS may be text, secrets never show", async () => {
  const env = makeEnv();
  env.CLIENTS = JSON.stringify(env.CLIENTS);
  assert.equal((await get(env, "/reviews/nobody")).status, 404);
  assert.equal((await get(env, "/reviews/constructor")).status, 404);
  assert.equal((await get(env, "/")).status, 404);
  delete env.GOOGLE_REFRESH_TOKEN;
  const s = await (await get(env, "/status/acme")).json();
  assert.equal(s.problem, "missing_secret");
  assert.ok(!JSON.stringify(s).includes("\"secret\""));
});

/* ---------- Approval ---------- */
const PASS = "Basic " + btoa("anyone:open sesame: yes");
const ids = async (env) => (await (await get(env, "/reviews/acme", { Origin: SITE })).json()).reviews.map((r) => r.id);
const approvalEnv = (client) => Object.assign(makeEnv({ approval: true, ...client }), { APPROVAL_PASSWORD: "open sesame: yes" });
const openPage = async (env) => (await get(env, "/approve/acme", { Authorization: PASS })).text();

// Sends the page's own form, with these IDs ticked.
function save(env, page, show, headers) {
  const body = new URLSearchParams();
  for (const m of page.matchAll(/name="seen" value="([^"]+)"/g)) body.append("seen", m[1]);
  for (const id of show) body.append("show", id);
  return worker.fetch(new Request("https://w.dev/approve/acme", { method: "POST", body, headers: { Authorization: PASS, Origin: "https://w.dev", ...headers } }), env, ctx());
}

test("approval: new reviews stay off the site until they are ticked", async () => {
  const env = approvalEnv();
  await cron(env);
  const first = await get(env, "/reviews/acme", { Origin: SITE });
  assert.ok(!(await first.text()).includes("Review 1"));
  let s = await (await get(env, "/status/acme")).json();
  assert.deepEqual([s.working, s.reviewsShown, s.reviewsWaiting], [true, 0, 2]);

  const res = await save(env, await openPage(env), ["r2"]);
  assert.equal(res.status, 200);
  assert.deepEqual(await ids(env), ["r2"]);
  s = await (await get(env, "/status/acme")).json();
  assert.deepEqual([s.reviewsShown, s.reviewsWaiting], [1, 0]);

  // The next day's new review waits, and the choices stay.
  google.reviews = () => Response.json({ reviews: [v1Review(3), v1Review(1), v1Review(2)] });
  await cron(env);
  assert.deepEqual(await ids(env), ["r2"]);
  assert.match(await openPage(env), /waiting for you \(1\)/);
  assert.equal(env.REVIEWS.options.get("approvals:acme"), undefined); // choices do not expire

  // Untick it again.
  await save(env, await openPage(env), []);
  assert.deepEqual(await ids(env), []);
});

test("approval: an edited review waits again, a new reply does not matter", async () => {
  const env = approvalEnv();
  await cron(env);
  await save(env, await openPage(env), ["r1", "r2"]);
  google.reviews = () => Response.json({ reviews: [
    v1Review(1, { comment: "Now it names a treatment", updateTime: "2026-12-20T00:00:00Z" }),
    v1Review(2, { updateTime: "2026-12-20T00:00:00Z", reviewReply: { comment: "Thanks" } })
  ] });
  const before = await openPage(env);
  await cron(env);
  assert.deepEqual(await ids(env), ["r2"]);
  // A page opened before the edit can't approve the new words.
  await save(env, before, ["r1", "r2"]);
  assert.deepEqual(await ids(env), ["r2"]);
});

test("approval: the page needs the password, a form from itself, and approval switched on", async () => {
  const env = approvalEnv();
  await cron(env);
  for (const auth of [undefined, "Basic " + btoa("anyone:wrong"), "Basic " + btoa("anyone:"), "Basic %%%", "Bearer x"]) {
    const res = await get(env, "/approve/acme", auth ? { Authorization: auth } : {});
    assert.equal(res.status, 401);
    assert.ok(!(await res.text()).includes("Review 1"));
  }
  const page = await openPage(env);
  assert.equal((await save(env, page, ["r1"], { Origin: "https://evil.example" })).status, 403);
  assert.equal((await save(env, page, ["r1"], { Authorization: "Basic " + btoa("anyone:wrong") })).status, 401);
  assert.deepEqual(await ids(env), []);

  delete env.APPROVAL_PASSWORD;
  assert.equal((await get(env, "/approve/acme", { Authorization: "Basic " + btoa("anyone:undefined") })).status, 503);
  assert.deepEqual(await ids(env), []); // no password: still nothing unapproved on the site
  assert.equal((await get(Object.assign(makeEnv(), { APPROVAL_PASSWORD: "x" }), "/approve/acme")).status, 404);
});

test("approval: review text can't run code on the page, and unknown IDs are not saved", async () => {
  const env = approvalEnv();
  google.reviews = () => Response.json({ reviews: [v1Review(1, { comment: '<script>alert("x")</script>', reviewer: { displayName: '"><img src=x>' } })] });
  await cron(env);
  const page = await openPage(env);
  assert.ok(!page.includes("<script>") && !page.includes("<img"));
  const fake = page.replace("<form", '<input name="seen" value="0123456789abcdef __proto__"><form');
  await save(env, fake, ["r1", "__proto__"]);
  assert.deepEqual(Object.keys(JSON.parse(env.REVIEWS.store.get("approvals:acme"))), ["r1"]);
  assert.deepEqual(await ids(env), ["r1"]);
});
