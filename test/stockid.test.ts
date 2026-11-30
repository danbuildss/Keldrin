// Stock ID: Genesis Edition. Labels, ranks and the card come only from chain balances + the holder index + verified
// Clanker launches; amounts are never in the output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionResult, parseAbi } from "viem";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { stockId, cardSvg, GENESIS } from "../src/api/stockid.ts";

const MC = parseAbi(["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])"]);
const T = ["0xb2000000000000000000002d0ba3164cc74f58b7", "0xb20000000000000000000078ee7ce2fe4908108c"];
const W = (n: number) => "0x" + n.toString(16).padStart(40, "0");
const word = (v: bigint) => "0x" + v.toString(16).padStart(64, "0");
function fakeRpc(balances: bigint[], contract = false) {
  return async (method: string) => {
    if (method === "eth_blockNumber") return "0x3d0b6c0";
    if (method === "eth_getCode") return contract ? "0x6080" : "0x";
    if (method === "eth_call") return encodeFunctionResult({ abi: MC, functionName: "aggregate3", result: [balances.map((b) => ({ success: true, returnData: word(b) as `0x${string}` }))] as never });
    throw new Error(method);
  };
}
async function seeded() {
  const db = await openDb();
  for (const [i, t] of T.entries()) await upsertAsset(db, { chain_id: 8453, contract_address: t, symbol_registry: i ? "NVDAc" : "GOOGLc", symbol_onchain: i ? "NVDAc" : "GOOGLc", name: "x", decimals_registry: 8, decimals_onchain: 8, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified", total_supply_raw: "100" } as never);
  // index: wallets 1 (day 3), 2 (day 40), 3 (day 90), a contract earlier than all; wallet 1 and 2 hold now
  const rows: [string, number, string, boolean, number][] = [[W(9), 49_874_600, "2026-08-12T13:00:00Z", true, 1], [W(1), 49_900_000, "2026-08-14T10:00:00Z", false, 2], [W(2), 51_000_000, "2026-09-20T10:00:00Z", false, 1], [W(3), 53_000_000, "2026-11-09T10:00:00Z", false, 0]];
  for (const [a, b, t, c, n] of rows) await db.query("INSERT INTO holder_index (address, first_block, first_time, first_token, is_contract, stocks_now, indexed_block) VALUES ($1,$2,$3,$4,$5,$6,60000000)", [a, b, t, T[1], c, n]);
  await db.query("INSERT INTO holder_index_runs (from_block, to_block, to_time, transfers, addresses, wallets_ever, wallets_now, contracts) VALUES (49874556, 60000000, '2026-11-29T14:00:00Z', 100, 4, 3, 2, 1)");
  return db;
}

test("stock id: early holder is an Equity Pioneer with rank by first receipt (contracts excluded) and day joined", async () => {
  const db = await seeded();
  try {
    const d: any = ((await stockId(db, W(1), fakeRpc([5n, 7n]) as never)).body as any).data;
    assert.equal(d.label, "pioneer");
    assert.equal(d.holder_rank, 1, "the earlier contract is not ranked");
    assert.equal(d.ranked_wallets, 3);
    assert.equal(d.day_joined, 3);
    assert.equal(d.stocks_held, 2);
    assert.equal(d.more_stocks_than_pct, 50, "holds 2: more than wallet 2 (1), not wallet 1 itself (2) → 1 of 2");
    assert.ok(d.steps.length >= 6 && d.steps.every((s: any) => typeof s.result === "string"));
    assert.doesNotMatch(JSON.stringify(d), /"bal"|amount|usd/i, "no amounts in the output");
  } finally { await db.close(); }
});

test("stock id: later holder ranks by first receipt; never-held is Early Explorer; contracts get no identity", async () => {
  const db = await seeded();
  try {
    const later: any = ((await stockId(db, W(2), fakeRpc([0n, 3n]) as never)).body as any).data;
    assert.equal(later.label, "specialist");
    assert.equal(later.holder_rank, 2);
    assert.equal(later.day_joined, 40);
    const former: any = ((await stockId(db, W(3), fakeRpc([0n, 0n]) as never)).body as any).data;
    assert.equal(former.label, "former");
    const none: any = ((await stockId(db, W(7), fakeRpc([0n, 0n]) as never)).body as any).data;
    assert.equal(none.label, "explorer");
    assert.equal(none.holder_rank, null);
    const c: any = ((await stockId(db, W(9), fakeRpc([1n, 0n], true) as never)).body as any).data;
    assert.equal(c.label, "contract");
    assert.equal(c.holder_rank, null);
    assert.equal((await stockId(db, "nope", fakeRpc([]) as never)).status, 400);
  } finally { await db.close(); }
});

test("stock id: the card shows the rank, day joined and stocks held, credits nothing it can't verify", async () => {
  const svg = cardSvg({ address: W(1), address_short: "0x0000…0001", label: "pioneer", title: "EQUITY PIONEER", line: "Among the first addresses to hold tokenized stocks on Base.", stocks_held: 2, top_holding: "NVDAc", more_stocks_than_pct: 50, first_held: "2026-08-14T10:00:00Z", day_joined: 3, holder_rank: 1, clanker_launches: 0, as_of: { index_time: "2026-11-29T14:00:00Z" } });
  assert.match(svg, />#1</);
  assert.match(svg, />Day 3</);
  assert.match(svg, /Top holding NVDAc/);
  assert.match(svg, /STOCK ID · GENESIS EDITION/);
  assert.match(svg, /width="1200" height="630"/); // horizontal: the shape X shows for link previews
  assert.match(svg, /First held 14 Aug 2026/); // fixed date format, no locale variants such as "Sept"
  assert.equal(GENESIS.launch_block, 49_874_556);
});

test("stock id: the Early Explorer card shows the live registry counts, not fixed numbers", () => {
  const svg = cardSvg({ address: W(9), address_short: "0x0000…0009", label: "explorer", title: "EARLY EXPLORER", line: "No tokenized stocks here yet.", stocks_held: 0, registry: { registered: 1234, issued_on_base: 56 }, as_of: { index_time: "2026-11-29T14:00:00Z" } });
  assert.match(svg, />1,234</);
  assert.match(svg, />56</);
  assert.doesNotMatch(svg, />435</);
});

test("stock id: every identity's line fits on the card in full (nothing cut off)", async () => {
  const { LABELS } = await import("../src/api/stockid.ts");
  for (const [label, v] of Object.entries(LABELS) as [string, { title: string; line: string }][]) {
    const svg = cardSvg({ address: W(9), address_short: "0x0000…0009", label, title: v.title, line: v.line, stocks_held: 0, registry: { registered: 1, issued_on_base: 1 }, as_of: { index_time: "2026-11-29T14:00:00Z" } });
    const shown = [...svg.matchAll(/font-size="24" fill="#fff" fill-opacity="0.9">([^<]*)</g)].map((m) => m[1]).join(" ");
    assert.equal(shown, v.line.replace(/&/g, "&amp;"), label);
    assert.ok(v.line.length <= 92, `${label}: keep the card line to two lines`);
  }
});

import { updateHolders } from "../src/pipeline/holders.ts";
test("holder index daily update: adds first receipts, applies net balances, updates stocks held, records the run", async () => {
  const db = await seeded();
  try {
    await db.query("INSERT INTO holder_balances (address, token, balance) VALUES ($1,$2,5),($1,$3,1)", [W(1), T[0], T[1]]);
    const topic = (a: string) => "0x" + a.slice(2).padStart(64, "0");
    const logs = [
      { address: T[1], topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", topic(W(1)), topic(W(5))], data: word(1n), blockNumber: "0x" + (60_000_010).toString(16), blockTimestamp: "0x6a2b0000" },
    ];
    const rpc = async (m: string, p: any[]) => {
      if (m === "eth_blockNumber") return "0x" + (60_000_100).toString(16);
      if (m === "eth_getLogs") return BigInt(p[0].fromBlock) <= 60_000_010n && BigInt(p[0].toBlock) >= 60_000_010n ? logs : [];
      if (m === "eth_getCode") return "0x";
      if (m === "eth_getBlockByNumber") return { timestamp: "0x6a2b1000" };
      throw new Error(m);
    };
    const r: any = await updateHolders(db, rpc, { lag: 30n });
    assert.equal(r.new_addresses, 1);
    const w5 = (await db.query<any>("SELECT stocks_now, is_contract FROM holder_index WHERE address = $1", [W(5)])).rows[0];
    assert.deepEqual([w5.stocks_now, w5.is_contract], [1, false]);
    const w1 = (await db.query<any>("SELECT stocks_now FROM holder_index WHERE address = $1", [W(1)])).rows[0];
    assert.equal(w1.stocks_now, 1, "sent its only NVDAc: GOOGLc remains");
    assert.equal((await db.query<any>("SELECT max(to_block)::text t FROM holder_index_runs")).rows[0].t, "60000070");
    assert.equal(((await updateHolders(db, rpc, { lag: 30n })) as any).skipped, "up to date");
  } finally { await db.close(); }
});

import { walletKind } from "../src/pipeline/walletKind.ts";
test("wallet kind: plain wallets, EIP-7702, ERC-4337 smart accounts and Safes are wallets; other contracts are not", async () => {
  const mk = (code: string, ep: string | Error, thr: string | Error) => async (m: string, p: any[]) => {
    if (m === "eth_getCode") return code;
    const r = p[0].data === "0xb0d691fe" ? ep : thr;
    if (r instanceof Error) throw r; return r;
  };
  const no = new Error("revert");
  assert.equal(await walletKind(mk("0x", no, no), W(1)), "wallet");
  assert.equal(await walletKind(mk("0xef0100" + "ab".repeat(20), no, no), W(1)), "wallet");
  assert.equal(await walletKind(mk("0x363d", "0x0000000000000000000000005ff137d4b0fdcd49dca30c7cf57e578a026d2789", no), W(1)), "wallet");
  assert.equal(await walletKind(mk("0x6080", no, word(2n)), W(1)), "wallet", "Safe with threshold 2");
  assert.equal(await walletKind(mk("0x6080", no, no), W(1)), "contract");
});

test("stock id stats over time: cards revealed per UTC hour (24) and day (30), zero-filled, only 'generated' counted", async () => {
  const db = await openDb();
  try {
    await db.query("INSERT INTO stockid_events (kind, label, client_hash, at) VALUES ('generated','pioneer','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', now() - interval '10 minutes'), ('generated','builder','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', now() - interval '10 minutes'), ('generated','pioneer','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', now() - interval '3 days'), ('page_view',NULL,'cccccccccccccccccccccccccccccccc', now() - interval '10 minutes'), ('generated','pioneer','dddddddddddddddddddddddddddddddd', now() - interval '40 days')");
    const s = (await db.query<{ s: any }>("SELECT stockid_series() AS s")).rows[0].s;
    const v = typeof s === "string" ? JSON.parse(s) : s;
    assert.equal(v.hours.length, 24);
    assert.equal(v.days.length, 30);
    const sum = (a: { n: number }[]) => a.reduce((x, p) => x + Number(p.n), 0);
    assert.equal(sum(v.hours), 2); // the two recent reveals; the page view and older ones are not counted
    assert.equal(sum(v.days), 3); // the 40-day-old reveal is outside the window
    assert.match(v.hours[23].t, /^\d{4}-\d\d-\d\dT\d\d:00:00Z$/);
    assert.match(v.days[29].t, /^\d{4}-\d\d-\d\d$/);
  } finally { await db.close(); }
});

test("stock id: each identity has its own card colour, and every colour keeps white text readable", async () => {
  const { COLOURS, LABELS } = await import("../src/api/stockid.ts");
  for (const label of Object.keys(LABELS)) assert.ok(COLOURS[label], `colour for ${label}`);
  assert.equal(new Set(Object.values(COLOURS)).size, Object.keys(COLOURS).length, "colours are distinct");
  const lum = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  for (const [k, hex] of Object.entries(COLOURS)) assert.ok(1.05 / (lum(hex) + 0.05) >= 4.5, `${k} ${hex}: white text contrast below 4.5:1`);
  const svg = cardSvg({ address: W(1), address_short: "x", label: "diversified", title: "DIVERSIFIED HOLDER", line: "x", stocks_held: 6, as_of: { index_time: "2026-11-29T14:00:00Z" } });
  assert.match(svg, new RegExp(`fill="${COLOURS.diversified}"`));
});

test("campaign launch period: all history is kept; the launch block counts only from the start; keldrin's own checks are not counted", async () => {
  const db = await openDb();
  try {
    const h = (c: string) => c.repeat(32);
    await db.query("INSERT INTO stockid_events (kind, label, client_hash, at) VALUES ('generated','pioneer',$1, now() - interval '2 days'), ('page_view',NULL,$1, now() - interval '2 days')", [h("a")]);
    const read = async () => { const s = (await db.query<{ s: any }>("SELECT stockid_stats() AS s")).rows[0].s; return typeof s === "string" ? JSON.parse(s) : s; };
    assert.equal((await read()).launch, null, "no launch block before the period starts");
    await db.query("INSERT INTO campaign_periods (name, starts_at, note) VALUES ('stockid_public_launch', now() - interval '1 hour', 'public launch')");
    await db.query("INSERT INTO stockid_events (kind, label, client_hash) VALUES ('generated','builder',$1), ('generated','pioneer',$2), ('share_clicked','builder',$1)", [h("b"), h("c")]);
    const s = await read();
    assert.equal(Number(s.cards_generated), 3, "all-time keeps pre-launch testing");
    assert.equal(Number(s.launch.cards_generated), 2);
    assert.equal(Number(s.launch.share_clicks), 1);
    assert.equal(Number(s.launch.page_views), 0);
    assert.equal(Number(s.launch.distinct_visitors_approx), 2);
    assert.deepEqual(Object.keys(s.launch.by_label).sort(), ["builder", "pioneer"]);
    assert.equal(Number((await db.query<{ n: number }>("SELECT count(*)::int n FROM stockid_events")).rows[0].n), 5, "nothing deleted");
  } finally { await db.close(); }
});

test("stock id: Builder only for launches the wallet started; being named as creator by another wallet does not count", async () => {
  const db = await seeded();
  try {
    const launch = (pool: string, creator: string, started: boolean | null) => db.query(
      `INSERT INTO platform_launches (chain_id, platform, version, pool_ref, community_token, stock_token, creator, currency0, currency1, fee, tick_spacing, hooks, liquidity_model, launch_supply_raw, launch_block, launch_tx, launch_time, config, source)
       VALUES (8453,'clanker','v5',$1,$2,$3,$4,$2,$3,0,200,'0xhook','locked_single_sided',1,60000000,'0xtx',now(),'{}','test')`,
      [pool, "0x" + pool.slice(-40), T[1], creator]).then(() => started === null ? null : db.query("INSERT INTO platform_launch_starters (chain_id, platform, pool_ref, launched_by, creator_started, source) VALUES (8453,'clanker',$1,$2,$3,'test')", [pool, started ? creator : W(99), started]));
    const review = (pool: string) => db.query("INSERT INTO platform_pool_reviews (review_id, chain_id, platform, pool_ref, verdict, detail) VALUES ($1 || 'r', 8453, 'clanker', $1, 'CONFIRMED', '{}')", [pool]);
    const P = (n: number) => "0x" + n.toString(16).padStart(64, "0");
    await launch(P(1), W(2), false); await review(P(1)); // someone else launched and named wallet 2
    await launch(P(2), W(3), null); await review(P(2));  // not checked yet: never counted
    await launch(P(3), W(7), true); await review(P(3));  // wallet 7 launched it itself
    const named: any = ((await stockId(db, W(2), fakeRpc([0n, 3n]) as never)).body as any).data;
    assert.notEqual(named.label, "builder");
    assert.equal(named.clanker_launches, 0);
    assert.equal(named.clanker_named_by_others, 1);
    assert.match(named.steps.find((s: any) => s.id === "builder").result, /named as creator on 1 launch another wallet started/);
    const unchecked: any = ((await stockId(db, W(3), fakeRpc([0n, 0n]) as never)).body as any).data;
    assert.notEqual(unchecked.label, "builder");
    const real: any = ((await stockId(db, W(7), fakeRpc([0n, 0n]) as never)).body as any).data;
    assert.equal(real.label, "builder");
    assert.equal(real.clanker_launches, 1);
  } finally { await db.close(); }
});
