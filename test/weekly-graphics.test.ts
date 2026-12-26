import { test } from "node:test";
import assert from "node:assert/strict";
import { coverSvg, statsSvg, validate, fan, pct, weekRange, svgText, bannedIn, type WeekData } from "../src/graphics/weekly.ts";

const base = (): WeekData => ({
  week_start: "2026-12-21", week_end: "2026-12-27", as_of: "2026-12-26",
  requests_weeks: [{ start: "2026-12-07", value: 29677 }, { start: "2026-12-14", value: 48625 }, { start: "2026-12-21", value: 50117 }],
  addresses: { value: 2305, prev: 1890 }, mcp_calls: { value: null }, stock_ids: { value: 862, prev: 3 },
  new_integrations: { value: 6, prev: 0 }, followers: { value: 628, prev: 333 }, prs_merged: { value: 24, prev: 33 },
  builders: [{ name: "Metraxia" }, { name: "ZEUS", since: "2026-12-21" }, { name: "r0" }],
});

test("weekly graphics: sizes, title, hero and chip", () => {
  const c = coverSvg(base()), s = statsSvg(base());
  assert.match(c, /width="1500" height="600"/);
  assert.match(s, /width="1080" height="1080"/);
  assert.match(svgText(c), /This Week in the Record/);
  assert.match(svgText(c), /21–27 Dec 2026/);
  assert.match(svgText(s), /50,117/);
  assert.match(svgText(s), /\+3\.1% vs last week/);
  assert.match(svgText(s), /week in progress/);
  assert.match(svgText(s), /the verified record for tokenized stocks on Base · usekeldrin\.co/);
  assert.match(svgText(s), /not counted yet/); // null stays "—", never a made-up number
});

test("weekly graphics: no token, price, volume or the word free on either image", () => {
  for (const svg of [coverSvg(base()), statsSvg(base())]) assert.equal(bannedIn(svgText(svg)), null, svgText(svg));
  for (const name of ["$KELD", "Free API", "Volume Co", "price bot"]) assert.throws(() => validate({ ...base(), builders: [{ name }] }), /not allowed/);
  assert.throws(() => validate({ ...base(), followers: { value: 1, note: "100% free" } }), /not allowed/);
});

test("weekly graphics: bad data fails closed", () => {
  assert.throws(() => validate({ ...base(), week_start: "2026-12-22" }), /Monday/);
  assert.throws(() => validate({ ...base(), week_end: "2026-12-28" }), /Sunday/);
  assert.throws(() => validate({ ...base(), requests_weeks: [{ start: "2026-12-21", value: 1 }] }), /at least 2/);
  assert.throws(() => validate({ ...base(), requests_weeks: [{ start: "2026-12-14", value: 1 }, { start: "2026-12-07", value: 2 }] }), /this week|oldest first/);
  assert.throws(() => validate({ ...base(), addresses: { value: -1 } }), /addresses/);
  assert.throws(() => validate({ ...base(), builders: [] }), /1 to 6/);
  assert.throws(() => validate({ ...base(), builders: Array.from({ length: 7 }, (_, i) => ({ name: "B" + i })) }), /1 to 6/);
});

test("weekly graphics: fan puts the largest card in the middle and draws it last", () => {
  for (const n of [1, 3, 5]) {
    const f = fan(n), top = f[f.length - 1];
    assert.equal(top.i, (n - 1) / 2);
    assert.equal(top.scale, Math.max(...f.map((p) => p.scale)));
  }
  const six = fan(6); assert.ok([2, 3].includes(six[5].i));
});

test("weekly graphics: helpers", () => {
  assert.equal(weekRange("2026-12-28", "2027-01-03"), "28 Dec 2026 – 3 Jan 2027");
  assert.equal(weekRange("2026-11-30", "2026-12-06"), "30 Nov – 6 Dec 2026");
  assert.equal(pct(50117, 48625)?.toFixed(1), "3.1");
  assert.equal(pct(5, 0), null);
  assert.doesNotMatch(statsSvg({ ...base(), as_of: null }), /week in progress/);
});
