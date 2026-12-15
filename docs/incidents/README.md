# Incidents

Every failed run of keldrin's own status check (every 6 hours) from 1 Dec 2026,
grouped by cause, with the fix. Started = first failed run; ended = first fully passing run after it. Times are UTC and come from the public GitHub Actions run list of `.github/workflows/status.yml`.
Machine-readable copy: `public/incidents.json`, shown on https://usekeldrin.co/status. Template: `TEMPLATE.md`.

| # | Started → ended (UTC) | What failed | Users saw | Fix |
|---|---|---|---|---|
| 1 | 2026-12-12 05:00 → 2026-12-13 13:36 | "No NAV feed unexpectedly stale" flagged ANTc during extended hours, 8 runs in a row | Nothing wrong served; the check was too strict | [#122](https://github.com/danbuildss/Keldrin/pull/122): the normal quiet spell after the close is no longer called stale |
| 2 | 2026-12-09 11:00 → 2026-12-09 23:00 | The same check flagged MSFTc in one run | Nothing wrong known to have been served | None of its own; cause unknown. May be the same cause as #1, not proven |
| 3 | 2026-12-04 23:00 → 2026-12-07 11:00 | API freshness and "robot runs ok" failed in 10 runs in a row: /health read the calendar job's completion marker, and the robot skipped discovery | Discovery not refreshed for about 2.5 days; identity could show as stale or unknown; answers kept their as-of times | [#92](https://github.com/danbuildss/Keldrin/pull/92): robot no longer needs full git history; /health reads the discovery run |
| 4 | 2026-12-04 11:00 → 2026-12-10 09:49 (single runs on 4, 9, 10 Dec) | Documented examples run from GitHub's servers lost the connection within a second while every site check passed | Nothing visible to users known | [#105](https://github.com/danbuildss/Keldrin/pull/105): a dropped connection is retried once; a wrong answer still fails |
| 5 | 2026-12-02 11:00 → 2026-12-02 17:00 | The documented CLI example "cli-context" got keldrin's INTERNAL error after about 10 s, one run | Unknown: a caller at that moment may have got the same error | None; cause unknown |
