# Changelog

## 0.2.0 (2026-12-28)

- Style options: set star color, spacing, corners and card background as CSS values
  on `.sq-reviews`.
- `data-card-size="equal"` keeps all cards the same height.
- Without these settings the block looks the same as 0.1.2.

## 0.1.2 (2026-12-28)

First public version. The plugin works as before.

- Sample reviews removed. `data-source` is now required: a JSON block on the page,
  a client key in your Worker, or a full https address.
- Cloudflare Worker 0.2.0 added: daily refresh from Google, several clients, allowed
  sites per client, and the last good reviews kept when Google fails.

## Before 0.1.2

Private test versions: grid and carousel layouts, initial circles in the Heading font,
and photos from a native List Section.
