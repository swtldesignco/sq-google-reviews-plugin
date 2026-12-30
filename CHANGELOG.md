# Changelog

## 0.3.1 (2026-12-30)

Use this in place of 0.3.0: that tag holds the 0.2.0 code by mistake.

- New `data-pin`: up to 5 review IDs that always show first, in the order you list them.
- `?reviews-debug` lists every review with its ID, date and first words, not only the
  ones on the page, and says why a pinned review does not show.
- Worker 0.4.0: `"keep": 500` on a client keeps older reviews, so that they can be pinned.
  Without it, the Worker works as before. Plugin 0.3.1 also works with Worker 0.3.0, but
  then only the newest 100 reviews can be pinned.
- A block without `data-pin` looks the same as 0.2.0.

## 0.2.0 (2026-12-28)

- Style options: set star color, spacing, corners and card background as CSS values
  on `.sq-reviews`.
- `data-card-size="equal"` keeps all cards the same height.
- `--sqgr-note-height: 0` hides the "Reviews from Google" note under the reviews.
- New "See more reviews" button that opens the business's Google listing. On by default;
  `data-more-button="false"` hides it.
- New `data-layout="marquee"`: one to three slow rows that never end and pause on hover.
- `data-width="full"` runs the marquee edge to edge; the rating and buttons stay in the block.
- Worker 0.3.0: with `"approval": true`, new live reviews wait until you tick them on a page with a password.
- Apart from the new button, a block without these settings looks the same as 0.1.2.

## 0.1.2 (2026-12-28)

First public version. The plugin works as before.

- Sample reviews removed. `data-source` is now required: a JSON block on the page,
  a client key in your Worker, or a full https address.
- Cloudflare Worker 0.2.0 added: daily refresh from Google, several clients, allowed
  sites per client, and the last good reviews kept when Google fails.

## Before 0.1.2

Private test versions: grid and carousel layouts, initial circles in the Heading font,
and photos from a native List Section.
