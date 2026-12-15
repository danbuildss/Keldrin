# Incident: <one line, plain words>

Copy this file to `docs/incidents/YYYY-MM-DD-short-name.md`, fill it in, and add a matching entry to
`public/incidents.json` (shown on /status). Facts only: every time, number and cause must be checkable from a
GitHub Actions log, a commit, a pull request or `/v1/status/history`. Write "unknown" rather than guess.
The founder approves the wording before it is merged (it is public).

| Field | Value |
|---|---|
| Started (UTC) | first failed run or first known bad time, with its log link |
| Ended (UTC) | first fully passing run after the fix, with its log link |
| Duration | hours, from the two times above |
| What users saw | what an API caller, agent or site visitor got (e.g. "data not refreshed", "HTTP 503", "nothing visible") |
| Data affected | which records or fields, and whether anything wrong was served (yes / no / unknown) |
| Detected by | which check, alert or person, and when |

## What happened
Two or three sentences.

## Root cause
The actual cause, with the commit or line that caused it if known.

## Fix
What changed, with the pull request link. Say whether it is a fix or a workaround.

## Follow-ups
- [ ] What would catch this earlier, or stop it happening again (each with an owner).
