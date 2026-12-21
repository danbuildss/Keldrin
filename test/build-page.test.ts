// Build with keldrin, Campaign 01 page (founder-approved 2026-12-18).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const h = readFileSync(new URL("../public/build.html", import.meta.url), "utf8");
const visible = h.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<style[\s\S]*?<\/style>/g, " ");

test("build page: shared menu and footer, approved facts, honest wording", () => {
  assert.match(h, /<nav id="nav"><\/nav>/);
  assert.match(h, /<footer id="foot"><\/footer>/);
  for (const s of ["$230", "$115", "$70", "$45", "$15 cash", "$100 Bankr LLM credits", "$60 Bankr LLM credits", "$40 Bankr LLM credits", "Sun 4 Jan 2027, 23:59", "Fri 8 Jan 2027", "x-keldrin-client", "No token purchase is needed"]) assert.ok(visible.includes(s), s);
  assert.match(visible, /Bankr is not a sponsor/);
  assert.match(visible, /not investment advice/i);
  for (const b of [/100% free/i, /never gated/i, /partner/i, /guarantee/i, /\bprofit\b/i, /airdrop/i, /safe to trade/i]) assert.doesNotMatch(visible, b, String(b));
  assert.doesNotMatch(h, /<script[^>]+src="https?:/, "no external scripts");
  assert.match(h, /href="https:\/\/t\.me\/usekeldrin"[^>]*>Join the builders on Telegram</, "builders Telegram link");
  assert.match(h, /href="https:\/\/github\.com\/danbuildss\/Keldrin"/, "GitHub link");
  assert.ok(existsSync(new URL("../public/build-og.png", import.meta.url)), "link preview image exists");
});

test("build page: the submit button only opens a Google Form link", () => {
  const cfg = JSON.parse(h.match(/<script type="application\/json" id="cfg">([\s\S]*?)<\/script>/)![1]);
  assert.equal(typeof cfg.FORM_URL, "string");
  if (cfg.FORM_URL) assert.match(cfg.FORM_URL, /^https:\/\/(docs\.google\.com\/forms\/|forms\.gle\/)/);
  assert.match(cfg.JOIN_URL, /^https:\/\/(docs\.google\.com\/forms\/|forms\.gle\/)/, "the join form is set");
  assert.notEqual(cfg.JOIN_URL, cfg.FORM_URL, "join and submit are different forms");
  for (const id of ["join", "join2", "submit", "submit2"]) assert.ok(h.includes(`id="${id}"`), id);
  assert.match(h, /\^https:\\\/\\\/\(docs\\\.google\\\.com\\\/forms\\\/\|forms\\\.gle\\\/\)/, "the page checks the link before using it");
});

test("campaign bar and homepage tag: only until the deadline, link to /build", async () => {
  const m = await import(new URL("../public/site.js", import.meta.url).href);
  assert.equal(m.CAMPAIGN.href, "/build");
  assert.equal(m.campaignLive(Date.parse("2026-12-21T15:00:00Z")), true);
  assert.equal(m.campaignLive(Date.parse("2027-01-04T23:59:59Z")), true);
  assert.equal(m.campaignLive(Date.parse("2027-01-05T00:00:00Z")), false);
  const home = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(home, /if \(campaignLive\(\)\)/, "the homepage tag is shown only while the campaign is live");
});
