// Phase 3 (founder-approved 2026-12-04): extended_session label and the extended-hours NAV rhythm.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyExtendedStaleness, extendedSecondsBetween, extendedSession, extendedWindowOf, marketNow } from "../src/lib/marketSession.ts";

const T = (s: string) => Date.parse(s) / 1000;
const label = (s: string) => extendedSession(T(s)).extended_session;

test("extended_session labels in New York time, including the holiday and early-close week", () => {
  assert.equal(label("2026-12-04T10:00:00Z"), "pre"); // Fri 05:00
  assert.equal(label("2026-12-04T15:00:00Z"), "regular");
  assert.equal(label("2026-12-04T22:00:00Z"), "post"); // Fri 17:00
  assert.equal(label("2026-12-05T01:30:00Z"), "weekend"); // Fri 20:30: no trading day next
  assert.equal(label("2026-12-06T12:00:00Z"), "weekend"); // Sunday morning
  assert.equal(label("2026-12-07T01:30:00Z"), "pause"); // Sun 20:30
  assert.equal(label("2026-12-07T03:00:00Z"), "overnight"); // Sun 22:00
  assert.equal(label("2026-12-07T08:00:00Z"), "overnight"); // Mon 03:00
  assert.equal(label("2026-12-08T01:30:00Z"), "pause"); // Mon 20:30
  assert.equal(label("2026-11-26T02:30:00Z"), "holiday"); // Wed 25 Nov 21:30, Thanksgiving next
  assert.equal(label("2026-11-26T15:00:00Z"), "holiday"); // Thanksgiving Day
  assert.equal(label("2026-11-27T03:00:00Z"), "overnight"); // Thu 22:00, Friday trades
  assert.equal(label("2026-11-27T19:00:00Z"), "post"); // early close 13:00, post to 17:00
  // `session` is unchanged; the new fields sit beside it
  const m = marketNow(T("2026-12-07T03:00:00Z"));
  assert.equal(m.session, "weekend");
  assert.equal(m.extended_session, "overnight");
  assert.equal(m.overnight_session!.status, "announced_not_confirmed");
  assert.equal(marketNow(T("2026-12-04T15:00:00Z")).overnight_session!.status, "not_started");
  assert.equal(label("2028-06-01T15:00:00Z"), "calendar_not_covered");
});

test("NAV update windows: 20:00 ET the evening before each trading day; none on holidays; early close + 2 h", () => {
  assert.equal(extendedWindowOf(T("2026-12-07T01:30:00Z")), "2026-12-07"); // Sun 20:30
  assert.equal(extendedWindowOf(T("2026-12-06T23:00:00Z")), null); // Sun 18:00
  assert.equal(extendedWindowOf(T("2026-11-26T15:00:00Z")), null); // Thanksgiving
  assert.equal(extendedWindowOf(T("2026-11-27T01:30:00Z")), "2026-11-27"); // Thu 20:30
  assert.equal(extendedWindowOf(T("2026-11-27T19:30:00Z")), "2026-11-27"); // early-close Friday 14:30
  assert.equal(extendedWindowOf(T("2026-11-27T20:30:00Z")), null); // 15:30, after close + 2 h
  // Friday 18:00 ET to Sunday 22:00 ET: 2 h on Friday + 2 h from Sunday 20:00
  assert.equal(extendedSecondsBetween(T("2026-12-04T23:00:00Z"), T("2026-12-07T03:00:00Z")), 4 * 3600);
});

test("extended staleness: unknown until measured, quiet outside windows, flagged past the longest normal quiet spell", () => {
  const now = T("2026-12-08T03:00:00Z"); // Mon 22:00 ET
  assert.equal(classifyExtendedStaleness(now, now - 600, undefined).reason, "extended_rhythm_not_measured_yet");
  assert.equal(classifyExtendedStaleness(now, now - 600, null).reason, "too_few_extended_rounds");
  assert.equal(classifyExtendedStaleness(now, now - 600, 1800).state, "fresh");
  const r = classifyExtendedStaleness(now, T("2026-12-07T20:30:00Z"), 1800, 3600);
  assert.equal(r.state, "unexpectedly_stale");
  assert.equal(r.window_seconds_since_round, 6.5 * 3600);
  // a slow feed whose longest normal quiet spell is 14 h is not flagged after 6.5 h
  assert.equal(classifyExtendedStaleness(now, T("2026-12-07T20:30:00Z"), 1800, 14 * 3600).state, "fresh");
  // one real outage cannot widen the threshold for good: the longest gap counts only up to 16 h
  assert.equal(classifyExtendedStaleness(now, now - 600, 1800, 100 * 3600).threshold_s, 16 * 3600);
  // the weekend adds nothing: Friday 19:00 ET round, Saturday noon
  assert.equal(classifyExtendedStaleness(T("2026-12-05T17:00:00Z"), T("2026-12-05T00:00:00Z"), 1800, 7200).state, "expected_quiet");
});

test("extended staleness: a feed quiet from Friday's close to the end of the window is not flagged (ANTc, 12 Dec 2026)", () => {
  // last round Fri 11 Dec 16:00:51 ET; Saturday the window seconds stay at 14,349 (to 20:00 ET). Short history: p99 4,653 s, max 10,447 s
  const r = classifyExtendedStaleness(T("2026-12-13T12:20:00Z"), T("2026-12-11T21:00:51Z"), 4653, 10447);
  assert.equal(r.threshold_s, 4.5 * 3600);
  assert.equal(r.state, "expected_quiet");
  // a feed silent since Friday midday is still flagged
  assert.equal(classifyExtendedStaleness(T("2026-12-13T12:20:00Z"), T("2026-12-11T17:00:00Z"), 4653, 10447).state, "unexpectedly_stale");
});
