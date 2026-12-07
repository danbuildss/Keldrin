// "Bad data is rejected" (verification integrity review, founder-approved 2026-12-07). One place that feeds wrong or
// missing evidence into keldrin's REAL checkers and proves none of it can come out as a pass. Each case names the fault
// in plain words; the expected outcome is REJECTED (the evidence contradicts the claim) or UNSURE / unknown (the
// evidence is missing). Related single-fault suites: test/asset-check-failclosed.test.ts (Asset Check single-fault cases),
// test/nav.test.ts (tampered NAV value, wrong ticker, wrong decimals, wrong phase boundary), test/dex.test.ts (wrong
// factory answer, wrong tokens, hooked or mis-keyed v4 pool), test/verify.test.ts (tampered SNDKc split).
// Every case runs offline on real recorded chain responses (fixtures/recorded) or a fake chain; nothing here calls a
// live service.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { providerClaim, verifyIssuerAction } from "../src/verify/verify.ts";
import { DEX_SEL, verifyDexPools } from "../src/verify/dexVerify.ts";
import { openDb, insertRecord, insertReview } from "../src/db/db.ts";
import { listEvents } from "../src/api/events.ts";
import { classifyStaleness } from "../src/lib/marketSession.ts";

const fx = JSON.parse(readFileSync(new URL("../fixtures/recorded/googlc-e82812a6.json", import.meta.url), "utf8"));
type Tx = { rpc: (m: string, p: unknown[]) => Promise<any>; getJson: (u: string) => Promise<any> };
/** Replays the real recorded responses; `alter` lets a case make the provider lie or fail. */
const replay = (alter: { rpc?: (m: string, p: unknown[], real: any) => any; json?: (u: string, real: any) => any } = {}): Tx => ({
  rpc: async (m, p) => {
    const k = `${m} ${JSON.stringify(p)}`;
    if (!(k in fx.transcript)) throw new Error(`not recorded: ${k}`);
    const real = structuredClone(fx.transcript[k]);
    return alter.rpc ? alter.rpc(m, p, real) : real;
  },
  getJson: async (u) => {
    const k = `GET ${JSON.stringify(u)}`;
    if (!(k in fx.transcript)) throw new Error(`not recorded: ${k}`);
    const real = structuredClone(fx.transcript[k]);
    return alter.json ? alter.json(u, real) : real;
  },
});
const rec = () => structuredClone(fx.record);
const notPass = (v: string) => v === "REJECTED" || v === "UNSURE";

test("baseline: the untouched real GOOGLc dividend record is CONFIRMED (so the cases below test the faults, not the harness)", async () => {
  assert.equal((await verifyIssuerAction(rec(), replay())).verdict, "CONFIRMED");
});

// ---- corporate actions and token identity: wrong claims in the record ----
const recordFaults: [string, "REJECTED" | "not_pass", (r: any) => void][] = [
  ["wrong multiplier after the dividend", "REJECTED", (r) => { r.action.multiplier_after_wad = (BigInt(r.action.multiplier_after_wad) + 10n ** 15n).toString(); }],
  ["wrong ratio", "REJECTED", (r) => { r.action.ratio = "1.01"; }],
  // LIMIT of this offline case: the neighbouring block is not in the recording, so the checker can only say UNSURE (never
  // CONFIRMED). The REJECTED proof for a wrong block is live-chain only: scripts/demo-wrong-data.ts (2026-12-07, public RPC)
  ["wrong activation block", "not_pass", (r) => { r.action.effective.block = Number(r.action.effective.block) + 1; }],
  ["wrong token identity: the record names another token's contract", "REJECTED", (r) => { r.asset.contract_address = "0xb20000000000000000000078ee7ce2fE4908108C"; }],
  ["wrong symbol for the contract", "REJECTED", (r) => { r.asset.symbol = "NVDAc"; }],
  ["corporate-action evidence missing: announcements removed", "REJECTED", (r) => { r.announcements = []; }],
];
for (const [name, want, mutate] of recordFaults) {
  test(`corporate action: ${name} → ${want === "REJECTED" ? "REJECTED" : "never CONFIRMED"}`, async () => {
    const r = rec();
    mutate(r);
    const v = (await verifyIssuerAction(r, replay())).verdict;
    if (want === "REJECTED") assert.equal(v, "REJECTED");
    else assert.ok(notPass(v), `got ${v}`);
  });
}

// ---- the data provider fails or lies ----
test("provider down: every chain read fails → UNSURE, never CONFIRMED", async () => {
  const down: Tx = { rpc: async () => { throw new Error("verifier: gave up (HTTP 503)"); }, getJson: replay().getJson };
  assert.equal((await verifyIssuerAction(rec(), down)).verdict, "UNSURE");
});
test("issuer API down: the corporate-action source cannot be fetched → never CONFIRMED", async () => {
  const down: Tx = { rpc: replay().rpc, getJson: async () => { throw new Error("verifier: HTTP 502"); } };
  assert.ok(notPass((await verifyIssuerAction(rec(), down)).verdict));
});
test("conflicting provider: the chain answers a different multiplier than the record → REJECTED", async () => {
  const lie = replay({ rpc: (m, p: any, real) => (m === "eth_call" && String(p[0]?.data).startsWith("0x1b3ed722") && typeof real === "string" ? "0x" + (BigInt(real) + 1n).toString(16).padStart(64, "0") : real) });
  assert.equal((await verifyIssuerAction(rec(), lie)).verdict, "REJECTED");
});
test("conflicting issuer source: the issuer API reports another status → REJECTED", async () => {
  const lie = replay({ json: (u, real) => (u.includes("/corporate-actions/") ? { ...real, status: "CANCELLED" } : real) });
  assert.equal((await verifyIssuerAction(rec(), lie)).verdict, "REJECTED");
});

// ---- DEX pools ----
const NV = "0xb20000000000000000000078ee7ce2fE4908108C", USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const POOL = "0x60661b315553EB81872deEA9a66d567Cf0CCd33B";
const HOSTS = { verifier: "v.example", indexer: "i.example" };
const v3 = { venue: "uniswap_v3", pool_ref: POOL, currency0: USDC, currency1: NV, quote: "USDC", fee: 3000, tick_spacing: null, hooks: null, stable: null };
const chain = (factoryReturns = POOL) => ({
  async rpc(_m: string, params: any[]) {
    const data: string = params[0].data, w = (a: string) => "0x" + a.slice(2).toLowerCase().padStart(64, "0");
    if (data.startsWith(DEX_SEL.getPoolV3)) return w(factoryReturns);
    if (data === DEX_SEL.token0) return w(USDC);
    if (data === DEX_SEL.token1) return w(NV);
    throw new Error("unexpected");
  },
});
test("DEX: a real pool re-derived from the canonical factory is CONFIRMED (baseline)", async () => {
  assert.equal((await verifyDexPools(NV, [v3], chain(), HOSTS)).verdict, "CONFIRMED");
});
test("DEX: a fake pool the canonical factory does not know → REJECTED", async () => {
  assert.equal((await verifyDexPools(NV, [{ ...v3, pool_ref: "0x1111111111111111111111111111111111111111" }], chain(), HOSTS)).verdict, "REJECTED");
});
test("DEX: provider down → never CONFIRMED", async () => {
  const v = (await verifyDexPools(NV, [v3], { rpc: async () => { throw new Error("HTTP 503"); } }, HOSTS)).verdict;
  assert.ok(notPass(v), `got ${v}`);
});
test("DEX and NAV: a verifier on the same provider as the indexer is not independent → UNSURE", async () => {
  assert.equal((await verifyDexPools(NV, [v3], chain(), { verifier: "x", indexer: "x" })).verdict, "UNSURE");
});

// ---- stale data ----
test("stale NAV: a feed silent past its in-session rhythm is unexpectedly_stale; with no measured rhythm it is unknown", () => {
  const t = (s: string) => Date.parse(s) / 1000;
  const now = t("2026-12-08T17:00:00Z"); // Tue 12:00 ET, regular session
  assert.equal(classifyStaleness(now, t("2026-12-08T15:00:00Z"), 600).state, "unexpectedly_stale");
  assert.equal(classifyStaleness(now, t("2026-12-08T16:59:00Z"), 600).state, "fresh");
  assert.equal(classifyStaleness(now, t("2026-12-08T16:59:00Z"), null).state, "unknown");
});

// ---- what the API serves ----
test("the API never serves a record whose latest review is not CONFIRMED", async () => {
  for (const verdict of ["REJECTED", "UNSURE"]) {
    const db = await openDb();
    try {
      const ins = await insertRecord(db, rec());
      await insertReview(db, { review_id: "r1", record_id: fx.record.record_id, revision: 1, payload_sha256: ins.hash, reviewer: "t", checked_at: "2026-11-27T10:00:00Z", verdict: verdict as never, claims: [], limitations: [] });
      assert.equal((await listEvents(db, {})).filter((e) => e.adjusted_at).length, 0, verdict);
      // a later CONFIRMED review of the same exact payload makes it servable (so the case above is the verdict's doing)
      await insertReview(db, { review_id: "r2", record_id: fx.record.record_id, revision: 1, payload_sha256: ins.hash, reviewer: "t", checked_at: "2026-11-28T10:00:00Z", verdict: "CONFIRMED", claims: [], limitations: [] });
      assert.equal((await listEvents(db, {})).filter((e) => e.adjusted_at).length, 1);
    } finally { await db.close(); }
  }
});
test("a CONFIRMED review of a different payload does not make an edited record servable", async () => {
  const db = await openDb();
  try {
    const ins = await insertRecord(db, rec());
    await insertReview(db, { review_id: "r1", record_id: fx.record.record_id, revision: 1, payload_sha256: "b".repeat(64), reviewer: "t", checked_at: "2026-11-27T10:00:00Z", verdict: "CONFIRMED", claims: [], limitations: [] });
    assert.notEqual(ins.hash, "b".repeat(64));
    assert.equal((await listEvents(db, {})).filter((e) => e.adjusted_at).length, 0, `review hash must equal ${ins.hash}`);
  } finally { await db.close(); }
});

// ---- the verifier's own provider ----
test("the corporate-action verifier reads its own provider, never the indexer's key", () => {
  const src = readFileSync(new URL("../src/verify/verify.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /RPC_AUTH_HEADERS/, "the indexer's RPC key must not reach the verifier");
  assert.match(src, /req\(VERIFY_RPC_URL,/);
});

test("shared provider: if the verifier and the indexer read the same RPC host, the record is UNSURE, never CONFIRMED", () => {
  assert.equal(providerClaim("https://mainnet.base.org", "https://mainnet.base.org").verdict, "UNSURE");
  assert.equal(providerClaim("https://mainnet.base.org", "https://base-mainnet.g.alchemy.com/v2/k").verdict, "CONFIRMED");
  assert.doesNotMatch(providerClaim("https://mainnet.base.org", "https://base-mainnet.g.alchemy.com/v2/secret").evidence, /secret/, "host only, never the key");
  const src = readFileSync(new URL("../src/verify/verify.ts", import.meta.url), "utf8");
  assert.match(src, /if \(tx === liveTransport\) \{\s*claims\.push\(providerClaim\(VERIFY_RPC_URL, RPC_URL\)\)/, "the live verifier applies the rule");
});
