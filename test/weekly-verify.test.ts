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

test("homepage listings: every name on the homepage row has a live check, and the checks read the right shape", async () => {
  const { HOMEPAGE_LISTINGS } = await import("../scripts/weekly-verify.ts");
  const html = (await import("node:fs")).readFileSync("public/index.html", "utf8");
  const row = html.slice(html.indexOf('<div class="listed"'), html.indexOf("</div>", html.indexOf('<div class="listed"')));
  // each link's accessible name: its aria-label, else its visible text
  const names = [...row.matchAll(/<a ([^>]*)>(.*?)<\/a>/g)].map((m) => /aria-label="([^"]+)"/.exec(m[1])?.[1] ?? m[2].replace(/<[^>]+>/g, "").trim());
  assert.deepEqual(names.sort(), HOMEPAGE_LISTINGS.map((l) => l.name).sort(), "homepage row and weekly check list the same places");
  const by = Object.fromEntries(HOMEPAGE_LISTINGS.map((l) => [l.name, l.live]));
  assert.equal(by["Bankr Skills"]("---\nname: keldrin\ndescription: x"), true);
  assert.equal(by["Bankr Skills"]("404: Not Found"), false);
  assert.equal(by["Official MCP Registry"](JSON.stringify({ servers: [{ server: { name: "io.github.danbuildss/keldrin" }, _meta: { "io.modelcontextprotocol.registry/official": { status: "active" } } }] })), true);
  assert.equal(by["Official MCP Registry"](JSON.stringify({ servers: [{ server: { name: "io.github.danbuildss/keldrin" }, _meta: { "io.modelcontextprotocol.registry/official": { status: "deleted" } } }] })), false);
  assert.equal(by["npm"](JSON.stringify({ "dist-tags": { latest: "0.7.4" } })), true);
  assert.equal(by["npm"]("{}"), false);
  assert.equal(by["Agentic Market"]("<html>… usekeldrin.co/docs …</html>"), true);
  assert.equal(by["Agentic Market"]("<html>Service not found</html>"), false);
  assert.equal(by["Agent402"](JSON.stringify({ origin: "https://usekeldrin.co", toolCount: 37 })), true);
  assert.equal(by["Agent402"](JSON.stringify({ origin: "https://usekeldrin.co", toolCount: 0 })), false);
});
