/* =========================================================
   sq-google-reviews v0.3.1
   Google reviews for Squarespace 7.1, rendered with native
   elements so Site Styles and section themes apply.
   SWTL Design Co
   ---------------------------------------------------------
   Place in a Code Block:
   <div class="sq-reviews" data-source="#my-reviews" data-layout="grid"></div>

   data-source      "#element-id" of JSON on the page | client key in your Worker | full https URL
   data-endpoint    Worker URL (or set window.sqGoogleReviews = { endpoint: "..." } once)
   data-layout      grid | carousel | marquee             (default grid)
   data-columns     cards per row on desktop              (default 3)
   data-max         most reviews to show                  (default 12)
   data-min-stars   hide reviews below this rating        (default 1)
   data-sort        newest | rating                       (default newest)
   data-pin         up to 5 review IDs, comma between     (shown first, in that order)
   data-lines       lines of text before "Read more"      (default 5)
   data-card-size   auto | equal                          (default auto)
   data-speed       marquee speed in px per second        (default 30)
   data-rows        marquee rows, 1 to 3                  (default 1)
   data-width       block | full, marquee edge to edge    (default block)
   data-more-button true | false, link to the profile     (default true)
   data-more-label  text of that button                   (default See more reviews)
   data-avatar      initial | google                      (default initial)
   data-avatar-size circle size in px                     (default 48)
   data-avatar-colors theme | rotate                      (default theme)
   data-photos      auto | none | List Section title      (default auto = List Section right above)
   data-summary     true | false                          (default true)
   data-replies     true | false                          (default false)
   Colors and spacing: CSS values on .sq-reviews, see README "Style options".
   Debug: add ?reviews-debug to the page URL.
   ========================================================= */
(function () {
  "use strict";

  if (window.__sqGoogleReviewsLoaded) return;
  window.__sqGoogleReviewsLoaded = true;

  var VERSION = "0.3.1";
  var SELECTOR = ".sq-reviews";
  var MAX_PINS = 5;
  var DEBUG = /[?&]reviews-debug\b/.test(window.location.search);

  /* ---------- 1. Icons (Heroicons v2, MIT, same set as the Will Myers toolkit) ---------- */
  var ICON = {
    star: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill-rule="evenodd" clip-rule="evenodd" d="M10.788 3.21c.448-1.077 1.976-1.077 2.424 0l2.082 5.006 5.404.434c1.164.093 1.636 1.545.749 2.305l-4.117 3.527 1.257 5.273c.271 1.136-.964 2.033-1.96 1.425L12 18.354 7.373 21.18c-.996.608-2.231-.29-1.96-1.425l1.257-5.273-4.117-3.527c-.887-.76-.415-2.212.749-2.305l5.404-.434 2.082-5.005Z"/></svg>',
    left: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18"/></svg>',
    right: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M13.5 4.5 21 12m0 0-7.5 7.5M21 12H3"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M15.75 5.25v13.5m-7.5-13.5v13.5"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.347a1.125 1.125 0 0 1 0 1.972l-11.54 6.347a1.125 1.125 0 0 1-1.667-.986V5.653Z"/></svg>'
  };

  /* ---------- 2. Helpers ---------- */
  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(url) {
    if (!url) return "";
    try {
      var u = new URL(url, window.location.href);
      return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
    } catch (e) {
      return "";
    }
  }

  function normName(name) {
    return String(name || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  function stripTags(html) {
    var div = document.createElement("div");
    div.innerHTML = html || "";
    return (div.textContent || "").trim();
  }

  function num(value, fallback) {
    var n = parseFloat(value);
    return isFinite(n) ? n : fallback;
  }

  function bool(value, fallback) {
    if (value == null || value === "") return fallback;
    return value !== "false" && value !== "0" && value !== "no";
  }

  function hash(str) {
    var h = 0;
    for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
    return Math.abs(h);
  }

  function initialOf(name) {
    var first = Array.from(String(name || "").trim())[0] || "?";
    return first.toLocaleUpperCase();
  }

  function isEditor() {
    return document.body.classList.contains("sqs-edit-mode-active");
  }

  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function timeAgo(iso) {
    var then = new Date(iso);
    if (isNaN(then)) return "";
    var seconds = (then.getTime() - Date.now()) / 1000;
    var units = [
      ["year", 31536000],
      ["month", 2592000],
      ["week", 604800],
      ["day", 86400],
      ["hour", 3600],
      ["minute", 60]
    ];
    var rtf = window.Intl && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat(document.documentElement.lang || "en", { numeric: "auto" }) : null;
    for (var i = 0; i < units.length; i++) {
      if (Math.abs(seconds) >= units[i][1] || units[i][0] === "minute") {
        var value = Math.round(seconds / units[i][1]);
        return rtf ? rtf.format(value, units[i][0]) : then.toLocaleDateString();
      }
    }
    return "";
  }

  /* ---------- 3. Settings ---------- */
  function pinList(value) {
    return (value || "").split(/[\s,]+/).filter(function (id, i, all) {
      return id && all.indexOf(id) === i;
    });
  }

  function readOptions(el) {
    var d = el.dataset;
    var globalCfg = window.sqGoogleReviews || {};
    return {
      source: (d.source || "").trim(),
      endpoint: (d.endpoint || globalCfg.endpoint || "").replace(/\/+$/, ""),
      // A visitor who asks for less motion gets the grid in place of the marquee.
      layout: d.layout === "carousel" ? "carousel" : d.layout === "marquee" && !reducedMotion() ? "marquee" : "grid",
      columns: Math.max(1, Math.min(6, Math.round(num(d.columns, 3)))),
      max: Math.max(1, Math.round(num(d.max, 12))),
      minStars: Math.max(1, Math.min(5, Math.round(num(d.minStars, 1)))),
      sort: d.sort === "rating" ? "rating" : "newest",
      pins: pinList(d.pin),
      lines: Math.max(1, Math.round(num(d.lines, 5))),
      cardSize: d.cardSize === "equal" ? "equal" : "auto",
      speed: Math.max(5, Math.min(200, num(d.speed, 30))),
      rows: Math.max(1, Math.min(3, Math.round(num(d.rows, 1)))),
      width: d.width === "full" ? "full" : "block",
      moreButton: bool(d.moreButton, true),
      moreLabel: (d.moreLabel || "").trim() || "See more reviews",
      avatar: d.avatar === "google" ? "google" : "initial",
      avatarSize: Math.max(24, Math.min(120, num(d.avatarSize, 48))),
      avatarColors: d.avatarColors === "rotate" ? "rotate" : "theme",
      photos: (d.photos || "auto").trim(),
      summary: bool(d.summary, true),
      replies: bool(d.replies, false)
    };
  }

  /* ---------- 4. Data ---------- */
  var cache = {};

  function loadData(opts) {
    var src = opts.source;
    if (!src) return Promise.reject(new Error("No data-source set"));

    if (src.charAt(0) === "#") {
      var node = document.getElementById(src.slice(1));
      if (!node) return Promise.reject(new Error("No element " + src));
      try {
        return Promise.resolve(JSON.parse(node.textContent));
      } catch (e) {
        return Promise.reject(new Error("JSON in " + src + " does not parse"));
      }
    }

    var url;
    if (/^https:\/\//.test(src)) url = src;
    else if (opts.endpoint) url = opts.endpoint + "/reviews/" + encodeURIComponent(src) + workerQuery(opts);
    else return Promise.reject(new Error("No endpoint set for source \"" + src + "\""));

    if (!cache[url]) {
      cache[url] = fetch(url, { credentials: "omit" }).then(function (res) {
        if (!res.ok) throw new Error("Reviews request failed (" + res.status + ")");
        return res.json();
      });
    }
    return cache[url];
  }

  // The Worker sends the newest reviews. Ask it for older pinned ones too, or for
  // every review it keeps when the debug table needs the IDs.
  function workerQuery(opts) {
    if (DEBUG) return "?all=1";
    var pins = opts.pins.slice(0, MAX_PINS);
    return pins.length ? "?pin=" + pins.map(encodeURIComponent).join(",") : "";
  }

  // Pinned reviews first, in the order of data-pin, then the rest by data-sort.
  function prepareReviews(data, opts) {
    var pins = opts.pins.slice(0, MAX_PINS);
    var list = (data && Array.isArray(data.reviews) ? data.reviews : []).filter(function (r) {
      return r && r.rating >= opts.minStars && String(r.text || "").trim();
    });
    list.sort(function (a, b) {
      var pinA = pins.indexOf(String(a.id));
      var pinB = pins.indexOf(String(b.id));
      if (pinA !== pinB) return pinA < 0 ? 1 : pinB < 0 ? -1 : pinA - pinB;
      if (opts.sort === "rating" && b.rating !== a.rating) return b.rating - a.rating;
      return new Date(b.createTime) - new Date(a.createTime);
    });
    return list.slice(0, opts.max);
  }

  /* ---------- 5. Photo overrides from a native List Section ---------- */
  function findPhotoSection(el, opts) {
    if (opts.photos === "none") return null;
    var host = el.closest("section.page-section, section");
    if (!host) return null;

    if (opts.photos === "auto") {
      var prev = host.previousElementSibling;
      while (prev && prev.tagName !== "SECTION") prev = prev.previousElementSibling;
      return prev && isListSection(prev) ? prev : null;
    }

    var wanted = opts.photos.toLowerCase();
    var sections = document.querySelectorAll("section.page-section, section.user-items-list-section");
    for (var i = 0; i < sections.length; i++) {
      if (!isListSection(sections[i])) continue;
      var title = sections[i].querySelector(".list-section-title, h1, h2, h3");
      if (title && title.textContent.trim().toLowerCase().indexOf(wanted) !== -1) return sections[i];
    }
    return null;
  }

  function isListSection(section) {
    // Only a single page section counts, never a wrapper that holds other sections.
    if (section.classList.contains("user-items-list-section")) return true;
    if (section.querySelector("section")) return false;
    return !!section.querySelector(".user-items-list, .list-item, [data-current-context]");
  }

  function readPhotoItems(section) {
    var items = [];

    // DOM read (Simple List, Banner and Carousel layouts)
    var nodes = section.querySelectorAll(".list-item, .user-items-list-carousel__slide, .user-items-list-banner-slideshow__slide");
    Array.prototype.forEach.call(nodes, function (node) {
      var title = node.querySelector(".list-item-content__title, .user-items-list-carousel__slide-title, h2, h3, h4");
      if (!title) return;
      var desc = node.querySelector(".list-item-content__description, .user-items-list-carousel__slide-description");
      var img = node.querySelector("img");
      items.push({
        title: title.textContent.trim(),
        description: desc ? desc.textContent.trim() : "",
        image: img ? img.getAttribute("data-src") || img.getAttribute("data-image") || img.currentSrc || img.getAttribute("src") || "" : ""
      });
    });

    // Fallback: the JSON Squarespace stores on the list container
    if (!items.length) {
      var ctxNode = section.querySelector("[data-current-context]");
      if (ctxNode) {
        try {
          var ctx = JSON.parse(ctxNode.getAttribute("data-current-context"));
          (ctx.userItems || ctx.items || []).forEach(function (it) {
            var image = it.image || {};
            items.push({
              title: stripTags(it.title),
              description: stripTags(it.description),
              image: image.assetUrl || image.url || it.imageUrl || ""
            });
          });
        } catch (e) {
          /* leave items empty */
        }
      }
    }

    return items.filter(function (it) { return it.title; }).map(function (it) {
      var desc = it.description.trim();
      var isInitial = desc.toLowerCase() === "initial";
      return {
        title: it.title,
        key: normName(it.title),
        // A single word with no spaces is a review ID; any other note is ignored.
        reviewId: desc && !isInitial && !/\s/.test(desc) ? desc : "",
        forceInitial: isInitial,
        image: sizeImage(it.image),
        used: false
      };
    });
  }

  function sizeImage(url) {
    if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml)[;,]/i.test(url || "")) return url;
    url = safeUrl(url);
    if (url && /squarespace-cdn\.com/.test(url) && !/[?&]format=/.test(url)) {
      url += (url.indexOf("?") === -1 ? "?" : "&") + "format=300w";
    }
    return url;
  }

  function matchPhoto(review, items) {
    var byId = null;
    var byName = null;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.reviewId) {
        if (it.reviewId === review.id) byId = it;
      } else if (!byName && it.key === normName(review.author && review.author.name)) {
        byName = it;
      }
    }
    var hit = byId || byName;
    if (hit) hit.used = true;
    return hit ? { item: hit, by: byId ? "review ID" : "name" } : null;
  }

  function hidePhotoSection(section) {
    if (!section) return;
    section.classList.add("sqgr-photo-source");
  }

  /* ---------- 6. Heading font for the initial circle ---------- */
  function headingFont(el) {
    var probe = null;
    var picks = ["h2", "h3", "h1", "h4"];
    for (var i = 0; i < picks.length && !probe; i++) {
      var found = document.querySelectorAll(picks[i]);
      for (var j = 0; j < found.length; j++) {
        if (!found[j].closest(".sqgr, .sqgr-photo-source")) {
          probe = found[j];
          break;
        }
      }
    }
    if (!probe) probe = el.querySelector(".sqgr-name");
    if (!probe) return;
    var cs = getComputedStyle(probe);
    el.style.setProperty("--sqgr-heading-font", cs.fontFamily);
    el.style.setProperty("--sqgr-heading-weight", cs.fontWeight);
    el.style.setProperty("--sqgr-heading-style", cs.fontStyle);
  }

  /* ---------- 7. Render ---------- */
  var ROTATE = [
    ["var(--primaryButtonBackgroundColor)", "var(--primaryButtonTextColor)"],
    ["var(--secondaryButtonBackgroundColor)", "var(--secondaryButtonTextColor)"],
    ["var(--headingMediumColor)", "var(--siteBackgroundColor)"],
    ["var(--tertiaryButtonBackgroundColor)", "var(--tertiaryButtonTextColor)"]
  ];

  function stars(rating, label) {
    var out = '<div class="sqgr-stars" role="img" aria-label="' + esc(label) + '">';
    for (var i = 1; i <= 5; i++) out += '<span class="sqgr-star' + (i <= rating ? " is-on" : "") + '">' + ICON.star + "</span>";
    return out + "</div>";
  }

  function avatarHtml(review, opts, photo) {
    var name = (review.author && review.author.name) || "Google user";
    var src = "";
    if (photo && !photo.item.forceInitial && photo.item.image) src = photo.item.image;
    else if (!photo && opts.avatar === "google") src = safeUrl(review.author && review.author.photoUrl);

    if (src) {
      return '<span class="sqgr-avatar is-photo"><img src="' + esc(src) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></span>';
    }
    var style = "";
    if (opts.avatarColors === "rotate") {
      var pair = ROTATE[hash(normName(name)) % ROTATE.length];
      style = ' style="--sqgr-avatar-bg:' + pair[0] + ";--sqgr-avatar-ink:" + pair[1] + '"';
    }
    return '<span class="sqgr-avatar is-initial"' + style + ' aria-hidden="true">' + esc(initialOf(name)) + "</span>";
  }

  function cardHtml(review, opts, photo, index) {
    var author = review.author || {};
    var name = author.name || "Google user";
    var profile = safeUrl(author.profileUrl);
    var reviewUrl = safeUrl(review.reviewUrl);
    var nameHtml = profile ? '<a href="' + esc(profile) + '" target="_blank" rel="noopener">' + esc(name) + "</a>" : esc(name);
    var meta = '<time datetime="' + esc(review.createTime) + '">' + esc(timeAgo(review.createTime)) + "</time>";
    if (review.translated) meta += ' <span class="sqgr-dot" aria-hidden="true">·</span> Translated by Google';

    var html = '<article class="sqgr-card" role="listitem" data-card="' + index + '">' +
      '<header class="sqgr-card-head">' + avatarHtml(review, opts, photo) +
      '<div class="sqgr-who"><h4 class="sqgr-name">' + nameHtml + "</h4>" +
      '<p class="sqsrte-small sqgr-meta">' + meta + "</p></div></header>" +
      stars(review.rating, review.rating + " out of 5 stars") +
      '<p class="sqgr-text">' + esc(review.text) + "</p>" +
      '<button type="button" class="sqgr-more" aria-expanded="false" hidden>Read more</button>';

    if (opts.replies && review.reply && review.reply.text) {
      html += '<div class="sqgr-reply"><p class="sqsrte-small"><strong>Response from the owner</strong></p><p class="sqsrte-small">' + esc(review.reply.text) + "</p></div>";
    }
    if (reviewUrl) {
      html += '<p class="sqsrte-small sqgr-link"><a href="' + esc(reviewUrl) + '" target="_blank" rel="noopener">View on Google</a></p>';
    }
    return html + "</article>";
  }

  function summaryHtml(data, opts) {
    var b = data.business || {};
    var rating = num(b.rating, 0);
    var count = Math.round(num(b.reviewCount, 0));
    if (!opts.summary || !rating) return "";
    var write = safeUrl(b.writeReviewUrl);
    return '<div class="sqgr-head">' +
      '<div class="sqgr-score-wrap">' +
      '<h3 class="sqgr-score">' + esc(rating.toFixed(1)) + "</h3>" +
      '<div><div class="sqgr-stars sqgr-stars--avg" role="img" aria-label="' + esc(rating.toFixed(1)) + ' out of 5 stars" style="--sqgr-fill:' + Math.max(0, Math.min(100, (rating / 5) * 100)) + '%">' +
      '<span class="sqgr-stars-base">' + repeat(ICON.star, 5) + "</span>" +
      '<span class="sqgr-stars-top">' + repeat(ICON.star, 5) + "</span></div>" +
      '<p class="sqsrte-small sqgr-count">' + (count ? esc(count) + " reviews on Google" : "Reviews on Google") + "</p></div></div>" +
      (write ? '<a class="sqs-block-button-element--small sqs-button-element--primary sqs-block-button-element sqgr-write" href="' + esc(write) + '" target="_blank" rel="noopener">Write a review</a>' : "") +
      "</div>";
  }

  function repeat(s, n) {
    var out = "";
    for (var i = 0; i < n; i++) out += s;
    return out;
  }

  function footHtml(data, opts) {
    var b = data.business || {};
    var link = safeUrl(b.reviewsUrl);
    var notes = [];
    if (opts.minStars > 1) {
      notes.push(opts.minStars === 5 ? "Showing 5 star reviews from Google." : opts.minStars === 4 ? "Showing 4 and 5 star reviews from Google." : "Showing " + opts.minStars + " to 5 star reviews from Google.");
    }
    var from = link ? '<a href="' + esc(link) + '" target="_blank" rel="noopener">Reviews from Google</a>' : "Reviews from Google";
    var html = "";
    var more = opts.moreButton && link ? '<a class="sqs-block-button-element--small sqs-button-element--secondary sqs-block-button-element sqgr-see-more" href="' + esc(link) + '" target="_blank" rel="noopener">' + esc(opts.moreLabel) + "</a>" : "";
    // The marquee's pause button shares the line with "See more reviews".
    var pause = opts.layout === "marquee" ? '<button type="button" class="sqgr-arrow sqgr-pause" aria-label="Pause reviews">' + ICON.pause + "</button>" : "";
    if (more || pause) html += '<div class="sqgr-cta">' + more + pause + "</div>";
    html += '<div class="sqgr-foot"><div class="sqgr-notes">' +
      '<p class="sqsrte-small sqgr-attrib">' + from + "</p>" +
      (notes.length ? '<p class="sqsrte-small sqgr-filter">' + esc(notes.join(" ")) + "</p>" : "") +
      "</div>";
    if (opts.layout === "carousel") {
      html += '<div class="sqgr-nav">' +
        '<button type="button" class="sqgr-arrow sqgr-prev" aria-label="Previous reviews">' + ICON.left + "</button>" +
        '<button type="button" class="sqgr-arrow sqgr-next" aria-label="Next reviews">' + ICON.right + "</button></div>";
    }
    return html + "</div>";
  }

  function render(el, data, opts) {
    var reviews = prepareReviews(data, opts);
    var photoSection = findPhotoSection(el, opts);
    var photoItems = photoSection ? readPhotoItems(photoSection) : [];
    hidePhotoSection(photoSection);

    var report = [];
    var cards = reviews.map(function (r, index) {
      var photo = matchPhoto(r, photoItems);
      report.push({
        name: (r.author && r.author.name) || "",
        id: r.id,
        avatar: photo ? (photo.item.forceInitial || !photo.item.image ? "initial (list)" : "photo") : opts.avatar === "google" && r.author && r.author.photoUrl ? "google photo" : "initial",
        matchedBy: photo ? photo.by : ""
      });
      return cardHtml(r, opts, photo, index);
    });
    var track = opts.layout === "marquee" ? marqueeHtml(cards, opts) :
      '<div class="sqgr-track" role="list"' + (opts.layout === "carousel" ? ' tabindex="0"' : "") + ">" + cards.join("") + "</div>";

    el.innerHTML = '<div class="sqgr" data-layout="' + opts.layout + '" data-card-size="' + opts.cardSize + '"' + (opts.layout === "marquee" ? ' data-width="' + opts.width + '"' : "") + ' role="region" aria-label="Google reviews"' +
      ' style="--sqgr-cols:' + opts.columns + ";--sqgr-cols-md:" + Math.min(opts.columns, 2) + ";--sqgr-lines:" + opts.lines + ";--sqgr-avatar-size:" + opts.avatarSize + 'px">' +
      summaryHtml(data, opts) +
      track +
      footHtml(data, opts) + "</div>";

    var root = el.firstChild;
    headingFont(root);
    // A note hidden with --sqgr-note-height: 0 must not catch the Tab key.
    var note = root.querySelector(".sqgr-notes");
    if (getComputedStyle(note).height === "0px") note.style.visibility = "hidden";
    wireReadMore(root);
    if (opts.layout === "carousel") wireCarousel(root);
    if (opts.layout === "marquee" && reviews.length) wireMarquee(root, opts);

    if (DEBUG || (isEditor() && !reviews.length)) {
      debugPanel(el, report, photoSection, photoItems, data, opts);
    }
  }

  /* ---------- 8. Read more ---------- */
  // In a marquee the same review is on the page more than once: keep the copies in step.
  function setOpen(root, index, open) {
    Array.prototype.forEach.call(root.querySelectorAll('.sqgr-card[data-card="' + index + '"]'), function (card) {
      var btn = card.querySelector(".sqgr-more");
      card.classList.toggle("is-open", open);
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      btn.textContent = open ? "Show less" : "Read more";
    });
    root.dispatchEvent(new CustomEvent("sqgr:open"));
  }

  function wireReadMore(root) {
    function check() {
      Array.prototype.forEach.call(root.querySelectorAll(".sqgr-card"), function (card) {
        var p = card.querySelector(".sqgr-text");
        var btn = card.querySelector(".sqgr-more");
        if (!p || !btn || card.classList.contains("is-open")) return;
        btn.hidden = p.scrollHeight <= p.clientHeight + 2;
      });
    }
    root.addEventListener("click", function (e) {
      var btn = e.target.closest(".sqgr-more");
      if (!btn) return;
      var card = btn.closest(".sqgr-card");
      setOpen(root, card.getAttribute("data-card"), !card.classList.contains("is-open"));
    });
    requestAnimationFrame(check);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(check);
    if (window.ResizeObserver) {
      var timer;
      new ResizeObserver(function () {
        clearTimeout(timer);
        timer = setTimeout(check, 120);
      }).observe(root);
    }
  }

  /* ---------- 9. Carousel ---------- */
  function wireCarousel(root) {
    var track = root.querySelector(".sqgr-track");
    var prev = root.querySelector(".sqgr-prev");
    var next = root.querySelector(".sqgr-next");
    var reduce = reducedMotion();

    function step() {
      var card = track.querySelector(".sqgr-card");
      if (!card) return track.clientWidth;
      var gap = parseFloat(getComputedStyle(track).columnGap) || 0;
      return card.getBoundingClientRect().width + gap;
    }
    function go(dir) {
      track.scrollBy({ left: dir * step(), behavior: reduce ? "auto" : "smooth" });
    }
    function update() {
      var max = track.scrollWidth - track.clientWidth - 2;
      prev.disabled = track.scrollLeft <= 2;
      next.disabled = track.scrollLeft >= max;
      root.classList.toggle("is-static", max <= 0);
    }
    prev.addEventListener("click", function () { go(-1); });
    next.addEventListener("click", function () { go(1); });
    track.addEventListener("keydown", function (e) {
      if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
      if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
    });
    track.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    update();
  }

  /* ---------- 10. Marquee ---------- */
  function marqueeHtml(cards, opts) {
    var rows = Math.min(opts.rows, cards.length) || 1;
    var html = "";
    for (var i = 0; i < rows; i++) {
      html += '<div class="sqgr-row"><div class="sqgr-rail" role="list">' +
        cards.filter(function (card, index) { return index % rows === i; }).join("") + "</div></div>";
    }
    return '<div class="sqgr-track">' + html + "</div>";
  }

  function wireMarquee(root, opts) {
    var track = root.querySelector(".sqgr-track");
    var button = root.querySelector(".sqgr-pause");
    var hover = false;
    var focus = false;
    var stopped = false;
    var shown = false; // true while the button shows "play"
    var visible = !window.IntersectionObserver;
    var frame = 0;
    var last = 0;

    var rows = Array.prototype.map.call(track.querySelectorAll(".sqgr-row"), function (el, i) {
      var rail = el.firstChild;
      return {
        el: el,
        rail: rail,
        originals: Array.prototype.slice.call(rail.children),
        base: opts.speed * (i % 2 ? -1 : 1), // every second row moves the other way
        speed: 0,
        x: 0,
        width: 0,
        drag: null
      };
    });

    // data-width="full": the rows reach both edges of the page section, and the
    // cards keep the size they have in the block. offsetLeft ignores animations.
    var bleed = 0;
    function widen() {
      if (opts.width !== "full") return;
      var section = root.closest("section") || document.documentElement;
      var left = 0;
      for (var node = root; node && node !== section; node = node.offsetParent) {
        if (!section.contains(node)) {
          left -= section.offsetLeft;
          break;
        }
        left += node.offsetLeft;
      }
      bleed = Math.max(0, left);
      root.style.setProperty("--sqgr-frame", root.clientWidth + "px");
      root.style.setProperty("--sqgr-bleed", bleed + "px");
      root.style.setProperty("--sqgr-full", section.clientWidth + "px");
    }

    function opened() {
      return !!root.querySelector(".sqgr-card.is-open");
    }
    function paused() {
      return stopped || hover || focus || opened();
    }

    // One set of cards, then as many copies as it takes to fill the row.
    function measure() {
      widen();
      rows.forEach(function (row) {
        var first = row.originals[0].getBoundingClientRect();
        var end = row.originals[row.originals.length - 1].getBoundingClientRect();
        var gap = parseFloat(getComputedStyle(row.rail).columnGap) || 0;
        row.width = end.right - first.left + gap;
        if (!(row.width > gap)) return;
        var sets = Math.ceil(row.el.clientWidth / row.width) + 1;
        var have = row.rail.children.length / row.originals.length;
        for (; have < sets; have++) {
          row.originals.forEach(function (card) {
            var copy = card.cloneNode(true);
            copy.setAttribute("aria-hidden", "true");
            Array.prototype.forEach.call(copy.querySelectorAll("a, button"), function (node) { node.tabIndex = -1; });
            row.rail.appendChild(copy);
          });
        }
        place(row);
      });
    }

    function place(row) {
      if (!row.width) return;
      row.x = ((row.x % row.width) + row.width) % row.width;
      row.rail.style.transform = "translate3d(" + -row.x + "px,0,0)";
    }

    function tick(now) {
      var dt = Math.min(0.05, last ? (now - last) / 1000 : 0);
      var hold = paused();
      var moving = false;
      last = now;
      rows.forEach(function (row) {
        if (row.drag) return;
        // Ease into and out of a pause, and out of a flick.
        var target = hold ? 0 : row.base;
        row.speed += (target - row.speed) * (1 - Math.exp(-dt * 5));
        if (hold && Math.abs(row.speed) < 1) row.speed = 0;
        row.x += row.speed * dt;
        place(row);
        if (row.speed || !hold) moving = true;
      });
      frame = moving && visible && !document.hidden && root.isConnected ? requestAnimationFrame(tick) : 0;
    }

    function wake() {
      var play = stopped || opened();
      if (play !== shown) {
        shown = play;
        button.innerHTML = play ? ICON.play : ICON.pause;
        button.setAttribute("aria-label", play ? "Play reviews" : "Pause reviews");
      }
      if (frame || !visible || document.hidden) return;
      last = 0;
      frame = requestAnimationFrame(tick);
    }

    // Pause on hover (mouse only: a finger has no hover)
    track.addEventListener("pointerenter", function (e) {
      if (e.pointerType === "mouse") { hover = true; wake(); }
    });
    track.addEventListener("pointerleave", function (e) {
      if (e.pointerType === "mouse") { hover = false; wake(); }
    });

    // Pause on keyboard focus, and bring the focused card into view
    track.addEventListener("focusin", function (e) {
      if (!e.target.matches(":focus-visible")) return;
      focus = true;
      rows.forEach(function (row) {
        var card = row.el.contains(e.target) && e.target.closest(".sqgr-card");
        if (!card) return;
        row.el.scrollLeft = 0;
        row.speed = 0;
        row.x = Math.max(0, card.getBoundingClientRect().left - row.rail.getBoundingClientRect().left - bleed);
        place(row);
      });
      wake();
    });
    track.addEventListener("focusout", function () { focus = false; wake(); });

    button.addEventListener("click", function () {
      if (stopped || opened()) {
        stopped = false;
        Array.prototype.forEach.call(root.querySelectorAll(".sqgr-card.is-open"), function (card) {
          if (card.classList.contains("is-open")) setOpen(root, card.getAttribute("data-card"), false);
        });
      } else {
        stopped = true;
      }
      wake();
    });
    root.addEventListener("sqgr:open", wake);

    // Drag or swipe a row
    rows.forEach(function (row) {
      row.el.addEventListener("scroll", function () { row.el.scrollLeft = 0; });
      row.el.addEventListener("dragstart", function (e) { e.preventDefault(); });
      row.el.addEventListener("pointerdown", function (e) {
        if (e.button) return;
        row.dragged = false;
        row.press = { id: e.pointerId, from: e.clientX };
      });
      row.el.addEventListener("pointermove", function (e) {
        if (!row.press || row.press.id !== e.pointerId) return;
        if (!row.drag) {
          if (Math.abs(e.clientX - row.press.from) < 6) return;
          row.drag = { x: e.clientX, t: e.timeStamp };
          row.dragged = true;
          row.speed = 0;
          row.el.setPointerCapture(e.pointerId);
          return;
        }
        var dx = row.drag.x - e.clientX;
        var dt = Math.max(1, e.timeStamp - row.drag.t) / 1000;
        row.speed = Math.max(-1500, Math.min(1500, row.speed * 0.6 + (dx / dt) * 0.4));
        row.x += dx;
        row.drag = { x: e.clientX, t: e.timeStamp };
        place(row);
      });
      function release(e) {
        if (!row.press || row.press.id !== e.pointerId) return;
        if (row.drag && e.timeStamp - row.drag.t > 80) row.speed = 0;
        row.press = null;
        row.drag = null;
        wake();
      }
      window.addEventListener("pointerup", release);
      window.addEventListener("pointercancel", release);
      // A drag that ends on a link or button must not press it.
      row.el.addEventListener("click", function (e) {
        if (!row.dragged) return;
        row.dragged = false;
        e.preventDefault();
        e.stopPropagation();
      }, true);
    });

    document.addEventListener("visibilitychange", wake);
    if (window.IntersectionObserver) {
      new IntersectionObserver(function (entries) {
        visible = entries[entries.length - 1].isIntersecting;
        wake();
      }).observe(track);
    }
    if (window.ResizeObserver) {
      var watch = new ResizeObserver(measure);
      watch.observe(root);
      if (opts.width === "full") watch.observe(root.closest("section") || document.documentElement);
    }
    // In the editor a block can move without a change of size.
    if (opts.width === "full" && isEditor()) {
      document.addEventListener("pointerup", function () { setTimeout(measure, 400); });
    }
    measure();
    // The first card starts in line with the rating.
    rows.forEach(function (row) { row.x = -bleed; place(row); });
    wake();
  }

  /* ---------- 11. Debug ---------- */
  function debugPanel(el, report, section, items, data, opts) {
    var unused = items.filter(function (it) { return !it.used; });
    var pins = opts.pins.slice(0, MAX_PINS);
    var shownIds = report.map(function (r) { return String(r.id); });
    // Reviews that are not on the page come after, so that you can copy their IDs too.
    var others = (data.reviews || []).filter(function (r) { return r && shownIds.indexOf(String(r.id)) < 0; }).map(function (r) {
      return { name: (r.author && r.author.name) || "", id: r.id, avatar: "", matchedBy: "" };
    });
    var details = {};
    (data.reviews || []).forEach(function (r) { if (r) details[r.id] = r; });
    var rows = report.concat(others).map(function (r) {
      var review = details[r.id] || {};
      var text = String(review.text || "");
      var state = shownIds.indexOf(String(r.id)) < 0 ? "no" : pins.indexOf(String(r.id)) < 0 ? "yes" : "pinned";
      return "<tr><td>" + esc(r.name) + "</td><td><code>" + esc(r.id) + "</code></td><td>" + state + "</td><td>" + esc(review.rating) + "</td><td>" + esc(String(review.createTime || "").slice(0, 10)) + "</td><td>" + esc(text.slice(0, 60)) + (text.length > 60 ? "…" : "") + "</td><td>" + esc(r.avatar) + (r.matchedBy ? " (by " + esc(r.matchedBy) + ")" : "") + "</td></tr>";
    }).join("");
    var notes = "";
    var missing = pins.filter(function (id) { return shownIds.indexOf(id) < 0; });
    if (missing.length) notes += "<p>Pinned but not shown: " + missing.map(function (id) { return "<code>" + esc(id) + "</code>"; }).join(", ") + ". The ID is not in the reviews, the review is below data-min-stars, or data-max is too low.</p>";
    if (opts.pins.length > MAX_PINS) notes += "<p>data-pin has " + opts.pins.length + " IDs. Only the first " + MAX_PINS + " count.</p>";
    var html = '<details class="sqgr-debug" open><summary>sq-google-reviews ' + VERSION + " debug</summary>" +
      "<p>Source: " + esc(data.source || "unknown") + ". Showing " + report.length + " of " + ((data.reviews || []).length) + " reviews. " +
      "Photo list: " + (section ? items.length + " items" : "none found") + ".</p>" +
      notes +
      "<table><thead><tr><th>Reviewer</th><th>Review ID</th><th>On the page</th><th>Stars</th><th>Posted</th><th>Text</th><th>Avatar</th></tr></thead><tbody>" + rows + "</tbody></table>" +
      (unused.length ? "<p>List items that match no review shown here: " + unused.map(function (u) { return esc(u.title); }).join(", ") + "</p>" : "") +
      "</details>";
    el.insertAdjacentHTML("beforeend", html);
    if (window.console && console.table) console.table(report);
  }

  function showError(el, err) {
    el.setAttribute("data-sqgr-error", err.message);
    if (DEBUG || isEditor()) {
      el.innerHTML = '<p class="sqsrte-small sqgr-error">Google reviews could not load: ' + esc(err.message) + "</p>";
    }
    if (window.console) console.warn("[sq-google-reviews]", err);
  }

  /* ---------- 12. Init ---------- */
  function init(el) {
    if (el.getAttribute("data-sqgr-ready")) return;
    el.setAttribute("data-sqgr-ready", "1");
    var opts = readOptions(el);
    loadData(opts).then(function (data) {
      render(el, data, opts);
    }).catch(function (err) {
      showError(el, err);
    });
  }

  function initAll() {
    Array.prototype.forEach.call(document.querySelectorAll(SELECTOR), init);
  }

  function boot() {
    initAll();
    // The editor swaps Code Block content while you edit: pick up new placements.
    var pending;
    new MutationObserver(function () {
      clearTimeout(pending);
      pending = setTimeout(initAll, 250);
    }).observe(document.body, { childList: true, subtree: true });
  }

  window.sqGoogleReviewsRefresh = function () {
    Array.prototype.forEach.call(document.querySelectorAll(SELECTOR), function (el) {
      el.removeAttribute("data-sqgr-ready");
      init(el);
    });
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
