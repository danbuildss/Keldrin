// Phase 3 weekly verification helpers: the stock rotation covers every NAV feed, and quote matching is exact text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickWeek, quoteFound, watchedListed, WATCHED_FEEDS } from "../scripts/weekly-verify.ts";

const S = ["AAPLc", "AMZNc", "ANTc", "CRCLc", "GOOGLc", "INTCc", "METAc", "MSFTc", "MSTRc", "NVDAc", "SNDKc", "SPCXc", "TSLAc"];

test("weekly rotation: 3 distinct stocks a week, stable within the week, every stock within 5 weeks", () => {
  const mon = new Date("2026-12-07T06:00:00Z"), sun = new Date("2026-12-13T23:00:00Z");
  assert.deepEqual(pickWeek(S, mon), pickWeek(S, sun));
  assert.equal(new Set(pickWeek(S, mon)).size, 3);
  const seen = new Set<string>();
  for (let w = 0; w < 5; w++) for (const s of pickWeek(S, new Date(mon.getTime() + w * 7 * 864e5))) seen.add(s);
  assert.equal(seen.size, S.length);
  assert.deepEqual(pickWeek(S.slice(0, 2), mon).length, 2, "fewer than 3 feeds: no repeats");
});

test("quote matching: whitespace and curly quotes are normalised; every part must be present", () => {
  const text = "The next cash dividend of $0.52  per share is to be paid on January 27, 2027, to stockholders of record as of the close of business on January 8, 2027. Board’s view";
  assert.ok(quoteFound(text, "The next cash dividend of $0.52 per share is to be paid on January 27, 2027"));
  assert.ok(quoteFound(text, "dividend of $0.52 per share … close of business on January 8, 2027 … Board's view"));
  assert.ok(!quoteFound(text, "dividend of $0.53 per share"));
  assert.ok(!quoteFound(text, "dividend of $0.52 per share … payable March 1"));
});

// Watch (founder yes 2026-12-18): the 8 extra Coinbase-named Chainlink feeds, information only
test("watchedListed: finds watched feeds on Coinbase's nav list case-insensitively; refuses an unexpected answer", () => {
  assert.equal(Object.keys(WATCHED_FEEDS).length, 8);
  const off = { nav_feeds: [{ contract_address: "0xb2", nav_feed_address: "0x04689a41629776563E6822F76f2e57D148d28513" }] };
  assert.deepEqual(watchedListed(off), { total: 1, listed: [] });
  const on = { nav_feeds: [...off.nav_feeds, { contract_address: "0xb3", nav_feed_address: WATCHED_FEEDS["NFLX ref"].toLowerCase() }] };
  assert.deepEqual(watchedListed(on), { total: 2, listed: ["NFLX ref"] });
  assert.throws(() => watchedListed({ data: [] }), /unexpected/);
  assert.throws(() => watchedListed(null), /unexpected/);
});
