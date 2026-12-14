# Dirt Time Web

Astro static site for dirttime.xyz (pages in `src/pages/`, assets in `public/`); GitHub Pages publishes `master`.
Run `npm run check` (build plus `scripts/check-site.mjs`: design tokens, accessibility, links, secrets) before calling work done; CI runs it on every pull request.

- This repo is public. Before pushing, read the whole staged diff for anything private: emails, internal URLs, unreleased features or copy, screenshots with personal data.
- `DESIGN.md` is the source of truth for colours, type, radii and spacing; change a token there first, then mirror it in `public/styles.css`.
