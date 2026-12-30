# sq-google-reviews

Google reviews for Squarespace 7.1 that use the site's own fonts and colors. The cards are native headings and paragraphs, so Site Styles and section color themes apply.

- Grid, carousel, or a slow marquee that never ends
- An initial circle for each reviewer, with your own photo as an option
- No fixed heights: the block resizes in the Squarespace editor

This repo holds only the code. Reviews stay on each client's own site, or in your own Worker.

## Install

**1. Load the plugin.** Paste this in the page's Settings > Advanced > Page Header Code Injection:

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/swtldesignco/sq-google-reviews-plugin@0.3.1/src/sq-google-reviews.css">
<script src="https://cdn.jsdelivr.net/gh/swtldesignco/sq-google-reviews-plugin@0.3.1/src/sq-google-reviews.js" defer></script>
```

**2. Add the reviews.** Choose one source.

A fixed set, in the same header field:

```html
<script type="application/json" id="my-reviews">
{
  "business": {
    "rating": 4.8,
    "reviewCount": 120,
    "reviewsUrl": "https://www.google.com/maps?cid=YOUR_PROFILE",
    "writeReviewUrl": "https://g.page/r/YOUR_PROFILE/review"
  },
  "reviews": [
    { "id": "1", "rating": 5, "author": { "name": "Reviewer name" }, "text": "Review text." }
  ]
}
</script>
```

Or live reviews, with the Worker below.

The "Write a review" button shows only when `writeReviewUrl` is set. It opens that business's own Google profile. Copy the link from "Ask for reviews" in the profile.

**3. Place the block.** Add a Code Block (HTML, Display Source off):

```html
<div class="sq-reviews" data-source="#my-reviews" data-layout="grid"></div>
```

## Settings

| Setting | Values | Default |
|---|---|---|
| `data-source` | `#element-id`, a client key in your Worker, or a full https address | required |
| `data-endpoint` | Worker address, needed with a client key | |
| `data-layout` | `grid`, `carousel`, `marquee` | `grid` |
| `data-speed` | Marquee speed, 5 to 200 pixels per second | `30` |
| `data-rows` | Marquee rows, 1 to 3. Every second row moves the other way | `1` |
| `data-width` | Marquee only. `full` runs the reviews edge to edge of the browser. The rating and the buttons stay in the block | `block` |
| `data-more-button` | `true`, `false` | `true` |
| `data-more-label` | Text of that button | `See more reviews` |
| `data-columns` | 1 to 6 | `3` |
| `data-max` | Most reviews to show | `12` |
| `data-min-stars` | 1 to 5 | `1` |
| `data-sort` | `newest`, `rating` | `newest` |
| `data-pin` | Up to 5 review IDs with commas between them. They show first, in that order | |
| `data-lines` | Lines of text before "Read more" | `5` |
| `data-card-size` | `auto`, `equal` (all cards the same height) | `auto` |
| `data-avatar` | `initial`, `google` | `initial` |
| `data-avatar-size` | 24 to 120 | `48` |
| `data-avatar-colors` | `theme`, `rotate` | `theme` |
| `data-photos` | `auto`, `none`, or the title of a List Section | `auto` |
| `data-summary` | `true`, `false` | `true` |
| `data-replies` | `true`, `false` | `false` |

Add `?reviews-debug` to the page address to see every review with its ID, and if it is on the page or pinned.

### Pin reviews

```html
<div class="sq-reviews" data-source="#my-reviews" data-pin="FIRST_ID,SECOND_ID"></div>
```

- Pinned reviews come first and count toward `data-max`. The rest follow by `data-sort`.
- Copy the IDs from the `?reviews-debug` table. It also names pinned IDs that do not show, and why.
- `data-min-stars` still applies, so that the note about the stars shown stays true.
- With live reviews, the Worker keeps the newest 100. To pin older ones, see "Keep older reviews".

### The "See more reviews" button

It opens the business's Google listing in a new tab, and shows only when `reviewsUrl` is set. It uses the site's secondary button style.

### Marquee

`data-layout="marquee"` moves the cards sideways without end. It pauses on hover, on keyboard focus, while a review is open, and with its own pause button. Visitors can also drag or swipe it. The pause button sits on the same line as "See more reviews". It stops when it is off screen. Visitors whose device asks for less motion see the grid.

### Style options

Colors and spacing are CSS values. Put this above the block in the same Code Block to change one block, or in Custom CSS to change the whole site. Delete a line to go back to the default.

```html
<style>
  .sq-reviews {
    --sqgr-star-color: #fbbc04;
    --sqgr-head-space: 48px;
  }
</style>
```

| Value | What it changes | Default |
|---|---|---|
| `--sqgr-star-color` | Filled stars. Google's yellow is `#fbbc04` | Primary button color |
| `--sqgr-star-empty` | Empty stars | Text color, 22% |
| `--sqgr-head-space` | Space under the rating and the button | Same as `--sqgr-gap` |
| `--sqgr-gap` | Space between cards | `24px` |
| `--sqgr-more-space` | Space above "See more reviews" | 1.5 times `--sqgr-gap` |
| `--sqgr-foot-space` | Space above the "Reviews from Google" note | Same as `--sqgr-gap` |
| `--sqgr-note-height` | Height of that note. `0` hides it and the space above it | `auto` |
| `--sqgr-pad` | Space inside a card | `24px` |
| `--sqgr-radius` | Card corners | `12px` |
| `--sqgr-card-bg` | Card background | Text color, 5% |

### Your own photos

Put a native List Section right above the reviews section. Give each item the reviewer's name as its title, and an image. The plugin uses the images and hides the list on the live site.

## Live reviews: the Worker

`worker/` is a Cloudflare Worker. Once a day it reads each client's Google reviews and serves them to the plugin.

1. Get Google's approval for the Business Profile APIs, and Manager access to the client's profile.
2. Create a KV namespace and bind it as `REVIEWS`.
3. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REFRESH_TOKEN` as secrets in Cloudflare. Never put them in a file.
4. Fill in `CLIENTS` in Cloudflare. `worker/wrangler.jsonc` shows the format.
5. Deploy, then add the daily cron `15 9 * * *`.
6. In the Code Block, set `data-source` to the client key and `data-endpoint` to the Worker address.

### Keep older reviews

The Worker keeps the newest 100 reviews of each client. Add `"keep": 500` to a client to keep up to that many, so that you can pin older ones. 500 is the most.

- The page still gets only the newest 100, plus the ones it pins.
- Each 50 reviews take one call to Google in the daily run. Cloudflare's free plan allows 50 calls in a run, for all clients together, so set `keep` only where you need it.
- Reviews in `"hide"` stay hidden, also when a page pins them.

### Approve reviews before they show

Add `"approval": true` to a client, and set a secret named `APPROVAL_PASSWORD` in Cloudflare. Make it long and random.

- New reviews then stay off the site until you tick them at `/approve/{client}`. The user name can be anything.
- Your choices stay when the daily refresh runs. If a reviewer edits the words or the stars, that review waits again.
- `/status/{client}` shows how many reviews are waiting. Nothing sends you a message about them.
- A change shows on the site within about an hour. The rating and the number of reviews still come from Google.

`/status/{client}` says if a client works and, if not, how to fix it. It uses Google's Business Profile Reviews API (v1alpha, an early version). To use the older API v4, add `"api": "v4"` and `"account"` to the client.

The Worker has run with Google's live v1alpha API since December 29, 2026. API v4 has been tested only with made-up answers. Run the tests with `npm test` in `worker/`.

Icons: Heroicons (MIT).
