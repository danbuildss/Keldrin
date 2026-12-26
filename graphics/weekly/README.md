# This Week in the Record: weekly graphics

Three images every week, built from one small JSON file:

- `weekly.png`, 1500 × 600 ("keldrin weekly" X Article cover, like a video thumbnail): one giant `hook` (max 3 words,
  e.g. `"62K"`, `"#1"`, `"8 teams"`), tag + dates top left, logo bottom right, the week's team logos blurred behind.
  No % changes, token, price or volume. A file with only `week_start`, `week_end`, `hook` and `builders` makes just this one.

- `cover.png`, 1500 × 600 (X Article cover): title, week dates, keldrin logo, fanned cards for the builders featured that week.
- `stats.png`, 1080 × 1080: weekly external API requests with the change vs last week, 6 tiles, a 5-week bar chart and builder logos.

## Each week

1. Copy last week's file to `graphics/weekly/<monday>.json` and set `week_start` (Monday), `week_end` (Sunday) and `as_of`.
   Before Sunday is over, the images say "week in progress" and "as of".
2. Run `scripts/weekly-graphics.sql` in Supabase (read-only). Paste the last 5 weeks into `requests_weeks`, and this week's
   and last week's `addresses` and `mcp_calls` (`value` and `prev`).
3. Type `followers` from X (`value` now, `prev` a week ago).
4. Leave `stock_ids`, `new_integrations`, `prs_merged` and `builders` as `"auto"`: they are read from keldrin's live API
   and GitHub. Or type them, or list builders by name: `"builders": ["ChipWorks", "Sotano"]` (1 to 6).
5. Export: `npm run weekly:graphics -- graphics/weekly/<monday>.json` (add `--scale 2` for 2× files).
   PNGs land in `output/weekly/<monday>/` (not committed). The script prints where each "auto" number came from.

A number that isn't known stays `null` and shows "—". The script refuses token, price or volume wording and the word "free".
A new builder's logo goes in `public/logos/` and in `LOGOS` in `scripts/weekly-graphics.ts`; without one it shows initials.
