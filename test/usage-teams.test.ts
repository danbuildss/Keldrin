// Usage truth A (founder yes 2026-12-29): weekly active teams, funnel and noise from the request log.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openDb } from "../src/db/db.ts";
import { handle } from "../src/api/server.ts";
import { usageTeams } from "../src/api/usage.ts";
import { confirmedClientNames } from "../src/api/stats.ts";

const DAY = 86_400_000;

test("usage teams: confirmed and unconfirmed teams apart, 2-week rule, funnel and noise; crawlers and internal left out", async () => {
  const db = await openDb();
  try {
    const add = (at: Date, o: { hash: string; route?: string; status?: number; tool?: string | null; name?: string | null; app?: string | null; internal?: boolean; kind?: string }) =>
      db.query("INSERT INTO api_requests (at, route, method, status, ms, client_kind, client_hash, internal, app, client_name, tool) VALUES ($1, $2, 'GET', $3, 5, $4, $5, $6, $7, $8, $9)", [
        at.toISOString(), o.route ?? "/v1/assets/{contract}/check", o.status ?? 200, o.kind ?? "script", o.hash.repeat(32).slice(0, 32), o.internal ?? false, o.app ?? null, o.name ?? null, o.tool ?? null,
      ]);
    const monday = new Date((await db.query<{ w: string }>("SELECT date_trunc('week', now() AT TIME ZONE 'UTC')::date::text AS w")).rows[0].w + "T10:00:00Z");
    const day = (week: number, d: number) => new Date(monday.getTime() - week * 7 * DAY + d * DAY);
    // logging starts 3 weeks back, so week -2 has a funnel and week -3 does not
    await add(day(3, 0), { hash: "0" });
    // NAVigator (confirmed): active in weeks -2 and -1 (3 answers on 2 days each week)
    for (const w of [2, 1]) for (const d of [0, 1, 1]) await add(day(w, d), { hash: "a", name: "NAVigator" });
    // "mybot" (unconfirmed): active in weeks -2 and -1 too, but never counted in the headline
    for (const w of [2, 1]) for (const d of [0, 2, 3]) await add(day(w, d), { hash: "b", name: "mybot" });
    // ChipWorks (confirmed): week -1 only, and one day only in week -2 (not active then)
    for (const d of [0, 0, 0]) await add(day(2, d), { hash: "c", name: "chipworks" });
    for (const d of [1, 2, 4]) await add(day(1, d), { hash: "c", name: "chipworks" });
    // a name with only errors and 402s never becomes active
    for (const d of [0, 1, 2]) await add(day(1, d), { hash: "d", name: "zeus", status: 402, route: "/x402/check" });
    // noise in week -1: MCP list calls with no tool, a crawler, a 404, a 400; MCP tool calls count as real
    await add(day(1, 0), { hash: "e", route: "/mcp", kind: "mcp" });
    await add(day(1, 0), { hash: "e", route: "/mcp", kind: "mcp", tool: "check_asset" });
    await add(day(1, 1), { hash: "f", app: "crawler", name: "crawlerteam" });
    for (const d of [1, 2, 3]) await add(day(1, d), { hash: "f", app: "crawler", name: "crawlerteam" });
    await add(day(1, 2), { hash: "9", status: 404, route: "(not found)" });
    await add(day(1, 2), { hash: "9", status: 400 });
    // review 29 Dec: an address whose only 200s are crawler requests, then one non-crawler 402, got no real answer
    await add(day(1, 0), { hash: "7", app: "crawler" });
    await add(day(1, 1), { hash: "7", app: "crawler" });
    await add(day(1, 2), { hash: "7", status: 402, route: "/x402/check" });
    // keldrin's own check: never counted
    for (const d of [0, 1, 2]) await add(day(1, d), { hash: "8", name: "NAVigator", internal: true });

    const u = (await usageTeams(db as never, 4, confirmedClientNames())) as any;
    assert.ok(u, "usage_teams answers");
    assert.equal(u.weeks.length, 4);
    assert.equal(u.weeks[0].in_progress, true);
    const w1 = u.weeks[1], w2 = u.weeks[2], w3 = u.weeks[3];
    assert.deepEqual([w1.teams_active_confirmed, w1.teams_active_unconfirmed], [2, 1], "week -1: NAVigator + ChipWorks confirmed; mybot unconfirmed; zeus (402s) and crawler left out");
    assert.equal(w1.confirmed_active_two_weeks, 1, "only NAVigator was active in week -2 as well");
    assert.deepEqual(w1.teams.map((t: any) => t.name).sort(), ["chipworks", "mybot", "navigator"]);
    assert.equal(w1.teams.find((t: any) => t.name === "mybot").confirmed, false);
    assert.equal(w1.teams.find((t: any) => t.name === "navigator").active_last_week_too, true);
    assert.equal(w1.teams.find((t: any) => t.name === "chipworks").active_last_week_too, false);
    assert.deepEqual([w2.teams_active_confirmed, w2.teams_active_unconfirmed], [1, 1], "week -2: ChipWorks had 3 answers on one day only");
    // noise in week -1
    assert.equal(w1.noise.payment_required, 4);
    assert.equal(w1.noise.mcp_without_tool, 1);
    assert.equal(w1.noise.crawlers, 6);
    assert.equal(w1.noise.not_found, 1);
    assert.equal(w1.noise.other_client_errors, 1);
    // funnel: a, b, c new in week -2 (all got answers; a and b came back another day and next week)
    assert.deepEqual(w2.funnel, { new: 3, got_real_answer: 3, came_back_another_day: 2, came_back_next_week: 3, sent_a_name: 3 });
    // week -1: new are d (402s only), e (MCP tool), g (errors); crawler f and internal h left out
    assert.deepEqual(w1.funnel, { new: 4, got_real_answer: 1, came_back_another_day: 1, came_back_next_week: 0, sent_a_name: 1 }, "address 7: crawler requests count neither as answers nor as days");
    assert.equal(w3.funnel, null, "logging began inside week -3, so new cannot be told from old");
    // review 29 Dec: a week not fully in the log is null, never 0; the two-week count also needs the week before
    assert.equal(w3.fully_logged, false);
    assert.deepEqual([w3.teams_active_confirmed, w3.teams, w3.noise, w3.confirmed_active_two_weeks], [null, null, null, null]);
    assert.equal(w2.confirmed_active_two_weeks, null, "week -3 is not fully logged, so week -2 cannot have a two-week count");
    assert.equal(w2.teams.find((t: any) => t.name === "navigator").active_last_week_too, null);
    // headline only: same team counts, no funnel
    const h = (await usageTeams(db as never, 4, confirmedClientNames(), false)) as any;
    assert.equal(h.weeks[1].confirmed_active_two_weeks, 1);
    assert.equal(h.weeks[1].funnel, null);
    // at most 12 weeks
    assert.equal(((await usageTeams(db as never, 26, confirmedClientNames(), false)) as any).weeks.length, 12);
    assert.equal(u.weeks[0].funnel.came_back_next_week, null, "the current week has no next week yet");
  } finally {
    await db.close();
  }
});

test("usage teams: private route needs the admin key; /v1/analytics shows only the confirmed 2-week count, no names", async () => {
  const db = await openDb();
  const prev = process.env.KELDRIN_ADMIN_TOKEN;
  process.env.KELDRIN_ADMIN_TOKEN = "t".repeat(40);
  const srv = createServer((req, res) => void handle(db as never, req, res)).listen(0);
  try {
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    assert.equal((await fetch(`${base}/v1/internal/usage-truth`)).status, 401);
    const r = await fetch(`${base}/v1/internal/usage-truth?weeks=3`, { headers: { authorization: `Bearer ${"t".repeat(40)}` } });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    const j = (await r.json()) as any;
    assert.equal(j.data.weeks.length, 3);
    assert.ok(j.meta.confirmed_names.includes("navigator"));
    const a = (await (await fetch(`${base}/v1/analytics`)).json()) as any;
    const t = a.data.usage.teams_active_two_weeks_confirmed;
    assert.ok(t, "the public number is present");
    assert.deepEqual([t.value, t.unavailable_reason], [null, "not measured yet"], "an empty log is not measured yet, never 0");
    assert.ok(!("teams" in t) && !JSON.stringify(t).includes("navigator"), "no names in public");
  } finally {
    srv.close();
    if (prev === undefined) delete process.env.KELDRIN_ADMIN_TOKEN; else process.env.KELDRIN_ADMIN_TOKEN = prev;
    await db.close();
  }
});
