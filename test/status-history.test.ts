// T049: status history API, /status page, incident log and the watchdog.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { openDb } from "../src/db/db.ts";
import { serve } from "../src/api/server.ts";
import { RUN_STORED } from "../src/ops/statusRecord.ts";
import { statusHistory, groupRuns, findGaps, failedKind, NO_RUN_HOURS } from "../src/api/statusHistory.ts";
import { judge, STATUS_MAX_HOURS, ROBOT_MAX_HOURS } from "../scripts/watchdog.mjs";

const pub = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");
const row = (run_id: string, name: string, ok: boolean, t: string, value: string | null = null, detail = "") => ({ run_id, name, ok, detail, value, t });

test("groupRuns: only completely stored runs count; failed checks keep their detail; newest first; log link from the run id", () => {
  const rows = [
    row("gh-10-1", "website", true, "2026-12-14T05:00:10Z"),
    row("gh-10-1", "nav stale", false, "2026-12-14T05:00:11Z", null, "unexpectedly stale: ANTc"),
    row("gh-10-1", "run stored", true, "2026-12-14T05:00:12Z", "2"),
    row("gh-11-1", "website", true, "2026-12-14T11:00:10Z"),
    row("gh-11-1", "run stored", true, "2026-12-14T11:00:11Z", "1"),
    row("gh-12-1", "website", true, "2026-12-14T17:00:10Z"), // no run stored row: partial
    row("gh-13-1", "website", true, "2026-12-14T23:00:10Z"),
    row("gh-13-1", "run stored", true, "2026-12-14T23:00:11Z", "3"), // count does not match: partial
  ];
  const { runs, partial } = groupRuns(rows);
  assert.equal(partial, 2);
  assert.deepEqual(runs.map((r) => r.run_id), ["gh-11-1", "gh-10-1"]);
  assert.equal(runs[1].all_passed, false);
  assert.deepEqual(runs[1].failed, [{ name: "nav stale", detail: "unexpectedly stale: ANTc", kind: "system" }]);
  assert.equal(runs[1].checks, 2, "the run stored row is not a check");
  assert.equal(runs[0].log_url, "https://github.com/danbuildss/Keldrin/actions/runs/11");
  assert.equal(runs[0].checked_at, "2026-12-14T11:00:10Z");
});

test("findGaps: stretches longer than 8 hours between runs and since the last run are listed, never filled in", () => {
  const mk = (t: string) => ({ run_id: "gh-1-1", checked_at: t, all_passed: true, checks: 1, failed: [], log_url: null });
  const runs = [mk("2026-12-14T23:00:00Z"), mk("2026-12-14T17:00:00Z"), mk("2026-12-13T23:00:00Z")]; // newest first
  assert.deepEqual(findGaps(runs, "2026-12-15T04:00:00Z"), [{ from: "2026-12-13T23:00:00Z", to: "2026-12-14T17:00:00Z", hours: 18 }]);
  const late = findGaps(runs, "2026-12-15T08:30:00Z");
  assert.deepEqual(late[0], { from: "2026-12-14T23:00:00Z", to: null, hours: 9.5 });
  assert.equal(NO_RUN_HOURS, 8);
});

test("statusHistory: not_yet_measured when empty, then all_passed / failing / no_recent_run from stored runs", async () => {
  const db = await openDb();
  try {
    let out = await statusHistory(db);
    assert.equal(out.status, 200);
    assert.equal((out.body as any).data.state, "not_yet_measured");
    assert.equal((out.body as any).data.summary.percent_all_passed, null, "no 0% before anything is measured");
    for (const [run, ok] of [["gh-1-1", true], ["gh-2-1", false]] as const) {
      await db.query("SELECT status_check_record($1, 'status', 'website', true, '', null)", [run]);
      await db.query("SELECT status_check_record($1, 'status', 'coverage adds up', $2, 'issued 236 + not issued 272 <> 509', 236)", [run, ok]);
      await db.query("SELECT status_check_record($1, 'status', 'run stored', true, '2 results stored', 2)", [run]);
    }
    await db.query("SELECT status_check_record('gh-3-1', 'weekly', 'verify-nav nvdac', false, '', null)"); // weekly runs are not here
    const soon = new Date(Date.now() + 60_000);
    out = await statusHistory(db, soon);
    const d = (out.body as any).data;
    assert.equal(d.summary.runs, 2);
    assert.equal(d.summary.runs_all_passed, 1);
    assert.equal(d.summary.percent_all_passed, 50);
    assert.ok(["failing", "all_passed"].includes(d.state), "same-second inserts: newest is either run");
    assert.equal(d.runs.filter((r: any) => !r.all_passed)[0].failed[0].detail, "issued 236 + not issued 272 <> 509");
    assert.ok(!JSON.stringify(d).includes("verify-nav"), "weekly results are not status runs");
    const later = new Date(Date.now() + 9 * 3.6e6);
    assert.equal(((await statusHistory(db, later)).body as any).data.state, "no_recent_run");
  } finally { await db.close(); }
});

test("HTTP: /v1/status/history is served with a short public cache and listed for agents; OpenAPI documents it", async () => {
  const db = await openDb();
  const srv = await serve(db, 0);
  try {
    const base = "http://127.0.0.1:" + (srv.address() as AddressInfo).port;
    const r = await fetch(base + "/v1/status/history");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("cache-control") ?? "", /public, max-age=60, s-maxage=300/);
    assert.equal(((await r.json()) as any).data.state, "not_yet_measured");
    const llms = await (await fetch(base + "/llms.txt")).text();
    for (const x of ["/v1/status/history", "GET /status"]) assert.ok(llms.includes(x), x);
    const root = (await (await fetch(base + "/v1")).json()) as any;
    assert.ok(JSON.stringify(root).includes("/v1/status/history"));
    const openapi = JSON.parse(readFileSync(new URL("../openapi/keldrin.v1.json", import.meta.url), "utf8"));
    assert.deepEqual(openapi.paths["/v1/status/history"].get.responses["200"].content["application/json"].schema.properties.data.properties.state.enum, ["all_passed", "data_flag", "failing", "no_recent_run", "not_yet_measured"]);
  } finally { srv.close(); await db.close(); }
});

test("/status page: reads the API live, escapes stored text, links only to this repo, and is linked from the footer and sitemap", () => {
  const page = pub("status.html");
  assert.match(page, /getJson\("\/v1\/status\/history"\)/);
  assert.match(page, /getJson\("\/incidents\.json"\)/);
  assert.match(page, /Nothing is shown rather than old results/);
  for (const must of [/esc\(f\.detail\)/, /esc\(f\.name\)/, /esc\(i\.what_failed\)/, /esc\(i\.title\)/]) assert.match(page, must, "stored text is escaped");
  assert.match(page, /safeUrl = \(u\) => \(typeof u === "string" && \/\^https:\\\/\\\/github\\\.com\\\/danbuildss\\\/Keldrin\\\//);
  assert.match(pub("site.js"), /<a href="\/status">Status<\/a>/);
  assert.match(pub("sitemap.xml"), /usekeldrin\.co\/status</);
});

test("incident log: public JSON matches the docs, every incident has times, a cause and a fix link in this repo", () => {
  const j = JSON.parse(pub("incidents.json"));
  const docs = readFileSync(new URL("../docs/incidents/README.md", import.meta.url), "utf8");
  assert.ok(j.incidents.length >= 1);
  for (const i of j.incidents) {
    for (const k of ["id", "started", "ended", "title", "what_failed", "users_saw", "fix"]) assert.ok(i[k], `${i.id}: ${k}`);
    assert.ok("fix_url" in i, `${i.id}: fix_url present (null when there is no fix)`);
    assert.ok(Date.parse(i.started) <= Date.parse(i.ended), `${i.id}: ends after it starts`);
    if (i.fix_url === null) assert.match(i.fix, /unknown|no fix/i, `${i.id}: no link only when no fix is claimed`);
    else {
      assert.match(i.fix_url, /^https:\/\/github\.com\/danbuildss\/Keldrin\/pull\/\d+$/);
      assert.ok(docs.includes(i.fix_url), `${i.id}: same fix in docs/incidents/README.md`);
    }
    assert.ok(docs.includes(i.started.slice(0, 16).replace("T", " ")), `${i.id}: same start time in docs/incidents/README.md`);
  }
  assert.match(readFileSync(new URL("../docs/incidents/TEMPLATE.md", import.meta.url), "utf8"), /Write "unknown" rather than guess/);
});

test("watchdog: fails when the status checks or the robot stop, passes when both ran recently", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");
  const hist = (t: string) => ({ data: { state: "all_passed", last_run: { checked_at: t } } });
  const health = (t: string, outcome = "ok") => ({ data: { last_run: { finished_at: t, outcome } } });
  assert.deepEqual(judge(hist("2026-12-15T11:00:00Z"), health("2026-12-14T21:29:45Z"), now), []);
  assert.match(judge(hist("2026-12-14T22:00:00Z"), health("2026-12-14T21:29:45Z"), now).join(), /status checks stopped/);
  assert.match(judge(hist("2026-12-15T11:00:00Z"), health("2026-12-13T05:00:00Z"), now).join(), /research robot stopped/);
  assert.match(judge(hist("2026-12-15T11:00:00Z"), health("2026-12-15T05:00:00Z", "failed"), now).join(), /outcome failed/);
  assert.match(judge(undefined, undefined, now).join(), /no data.*no last run/);
  assert.deepEqual(judge(hist("2026-12-15T11:00:00Z"), { data: { last_run: { started_at: "2026-12-15T11:50:00Z", finished_at: null } } }, now), [], "a run in progress is not an alarm");
  assert.match(judge(hist("2026-12-15T11:00:00Z"), { data: { last_run: { started_at: "2026-12-13T21:00:00Z", finished_at: null } } }, now).join(), /stuck/);
  assert.match(judge({ data: { state: "not_yet_measured" } }, health("2026-12-15T05:00:00Z"), now).join(), /no stored run/);
  assert.equal(STATUS_MAX_HOURS, 13);
  assert.equal(ROBOT_MAX_HOURS, 30);
  const wf = readFileSync(new URL("../.github/workflows/watchdog.yml", import.meta.url), "utf8");
  assert.match(wf, /schedule:/);
  assert.doesNotMatch(wf, /secrets\./, "no secrets");
  assert.match(wf, /node scripts\/watchdog\.mjs/);
});

// Founder-approved 2026-12-22: an issuer not yet applying a declared corporate action is a data flag, not keldrin failing
test("failedKind: an issuer-delayed corporate action is a data flag; anything else on that check fails closed", () => {
  const n = "no corporate action overdue";
  assert.equal(failedKind({ name: n, detail: "NEMc dividend payable 2026-12-21 not applied onchain" }), "data_flag");
  assert.equal(failedKind({ name: n, detail: "NEMc dividend payable 2026-12-21; MRVLc stock_split payable 2026-10-29 not applied onchain" }), "data_flag");
  assert.equal(failedKind({ name: n, detail: "NEMc dividend payable null not applied onchain" }), "system", "undated fails closed");
  assert.equal(failedKind({ name: n, detail: "HTTP 500 from /v1/events" }), "system", "a fetch error is keldrin's problem");
  assert.equal(failedKind({ name: n, detail: "NEMc dividend payable 2026-12-21 not applied onchain; extra" }), "system");
  assert.equal(failedKind({ name: n, detail: "" }), "system");
  assert.equal(failedKind({ name: n, detail: "NEMc dividend payable 2026-12-21 not applied onchain (+3 more)" }), "system", "hidden items may be undated: fail closed");
  assert.equal(failedKind({ name: "corporate-action timing adds up", detail: "NEMc dividend payable 2026-12-21 not applied onchain" }), "system", "only that check");
  const runs = groupRuns([
    { run_id: "gh-1-1", t: "2026-12-21T23:21:00Z", name: "website", ok: true, detail: "200", value: null },
    { run_id: "gh-1-1", t: "2026-12-21T23:21:00Z", name: n, ok: false, detail: "NEMc dividend payable 2026-12-21 not applied onchain", value: null },
    { run_id: "gh-1-1", t: "2026-12-21T23:21:01Z", name: RUN_STORED, ok: true, detail: "", value: "2" },
  ] as never).runs;
  assert.equal(runs[0].all_passed, false, "never hidden: the strict score still counts it");
  assert.equal(runs[0].system_passed, true);
});

// Status wording plan (founder-approved 2026-12-18): extended-hours NAV staleness alone is a data flag, never hidden
test("failedKind: only the NAV staleness check with every token in extended hours is a data flag; anything else is system", () => {
  const n = "no nav feed unexpectedly stale";
  assert.equal(failedKind({ name: n, detail: "unexpectedly stale: TSLAc (extended hours)" }), "data_flag");
  assert.equal(failedKind({ name: "no NAV feed unexpectedly stale", detail: "unexpectedly stale: TSLAc (extended hours), SPCXc (extended hours)" }), "data_flag");
  assert.equal(failedKind({ name: n, detail: "unexpectedly stale: TSLAc" }), "system", "main-session staleness is a real failure");
  assert.equal(failedKind({ name: n, detail: "unexpectedly stale: TSLAc (extended hours), NVDAc" }), "system", "one main-session token makes it system");
  assert.equal(failedKind({ name: n, detail: "unexpectedly stale: TSLAc (extended hours); staleness unreadable" }), "system", "any extra detail fails closed");
  assert.equal(failedKind({ name: n, detail: "" }), "system");
  const cut = "unexpectedly stale: " + Array.from({ length: 7 }, (_, i) => `ABCDE${i}c (extended hours)`).join(", ");
  assert.equal(cut.length, 200, "exactly the cut length, ending in a complete \"(extended hours)\"");
  assert.equal(failedKind({ name: n, detail: cut.slice(0, 200) }), "system", "a detail cut at 200 characters may hide a real failure");
  assert.equal(failedKind({ name: n, detail: "unexpectedly stale: " + Array.from({ length: 6 }, (_, i) => `ABCDE${i}c (extended hours)`).join(", ") }), "data_flag", "six tokens fit uncut");
  assert.equal(failedKind({ name: "api freshness", detail: "unexpectedly stale: TSLAc (extended hours)" }), "system", "other checks never become flags");
});

test("statusHistory: a run whose only failure is a data flag is state data_flag; strict and system scores both served", async () => {
  const db = await openDb();
  try {
    const rec = async (run: string, name: string, ok: boolean, detail: string) => db.query("SELECT status_check_record($1, 'status', $2, $3, $4, null)", [run, name, ok, detail]);
    // older run: a real failure; newer run: only the extended-hours flag (stored a second later so order is certain)
    await rec("gh-1-1", "api freshness", false, "data 30 h old");
    await db.query("SELECT status_check_record('gh-1-1', 'status', 'run stored', true, '1 results stored', 1)");
    await db.query("UPDATE status_checks SET checked_at = checked_at - interval '1 hour' WHERE run_id = 'gh-1-1'");
    await rec("gh-2-1", "no nav feed unexpectedly stale", false, "unexpectedly stale: TSLAc (extended hours)");
    await db.query("SELECT status_check_record('gh-2-1', 'status', 'run stored', true, '1 results stored', 1)");
    const d = ((await statusHistory(db, new Date(Date.now() + 60_000))).body as any).data;
    assert.equal(d.state, "data_flag");
    assert.equal(d.last_run.system_passed, true);
    assert.equal(d.last_run.failed[0].kind, "data_flag");
    assert.equal(d.summary.runs_all_passed, 0, "strict score unchanged: a flagged run did not pass every check");
    assert.equal(d.summary.runs_system_passed, 1);
    assert.equal(d.summary.percent_system_passed, 50);
    assert.equal(d.runs[1].system_passed, false);
    assert.equal(d.runs[1].failed[0].kind, "system");
    await rec("gh-3-1", "api freshness", false, "data 30 h old");
    await rec("gh-3-1", "no nav feed unexpectedly stale", false, "unexpectedly stale: TSLAc (extended hours)");
    await db.query("SELECT status_check_record('gh-3-1', 'status', 'run stored', true, '2 results stored', 2)");
    await db.query("UPDATE status_checks SET checked_at = checked_at + interval '1 minute' WHERE run_id = 'gh-3-1'");
    assert.equal(((await statusHistory(db, new Date(Date.now() + 120_000))).body as any).data.state, "failing", "a flag plus a real failure is failing");
  } finally { await db.close(); }
});

test("status page: amber data-flag wording, red kept for failing, both scores shown", () => {
  const page = readFileSync(new URL("../public/status.html", import.meta.url), "utf8");
  assert.match(page, /failing: \["A check is failing", "var\(--bad\)"\]/);
  assert.match(page, /data_flag: \["Working · data flag", "var\(--warn\)"\]/);
  assert.match(page, /system checks passed in/);
  assert.match(page, /x\.system_passed \? "flag" : "fail"/);
});
