import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { verifyMessage } from "viem";
import { openDb } from "../src/db/db.ts";
import { handle } from "../src/api/server.ts";
import { guardHealth } from "../src/guard/health.ts";
import { challengeText, challengeValid, MAX_WALLETS, readTreasuryTransfer, scanTreasury, TRANSFER_TOPIC, USDC_BASE, useWalletDeps, WALLET_MAX_MICROS, WALLET_MIN_MICROS } from "../src/guard/wallet.ts";
import { DIRECT_PAY_TO, indexTreasury } from "../src/pipeline/payments.ts";
import { guardConfig } from "../src/guard/crypto.ts";

// Guard wallet top-ups (048; founder approved 2027-01-02, plans/2027-01-02-guard-wallet-topups-addon.md)
const ENV = { GUARD_KEY_PEPPER: "p".repeat(40), GUARD_SECRET_KEY: Buffer.alloc(32, 7).toString("base64") };
const ADMIN = "a".repeat(32);
const TREASURY = DIRECT_PAY_TO.toLowerCase();
const pad = (a: string) => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const hex = (n: bigint) => "0x" + n.toString(16).padStart(64, "0");
const txh = (n: number) => "0x" + n.toString(16).padStart(64, "0");

/** A tiny fake Base: receipts by hash, a head block, and Transfer logs for the robot's scan. */
function fakeChain() {
  const receipts = new Map<string, any>();
  let head = 78_401_000n; // the "safe" block
  const transfer = (from: string, to: string, micros: bigint, token = USDC_BASE) => ({ address: token, topics: [TRANSFER_TOPIC, pad(from), pad(to)], data: hex(micros) });
  const add = (hash: string, block: bigint, logs: any[], status = "0x1") => receipts.set(hash, { blockNumber: "0x" + block.toString(16), status, logs: logs.map((l, i) => ({ ...l, transactionHash: hash, blockNumber: "0x" + block.toString(16), logIndex: "0x" + i.toString(16) })) });
  const rpc = async (m: string, p: any[]) => {
    if (m === "eth_getBlockByNumber" && p[0] === "safe") return { number: "0x" + head.toString(16) };
    if (m === "eth_getTransactionReceipt") return receipts.get(p[0]) ?? null;
    if (m === "eth_getLogs") {
      const f = p[0], a = BigInt(f.fromBlock), b = BigInt(f.toBlock);
      return [...receipts.values()].filter((r) => r.status === "0x1" && BigInt(r.blockNumber) >= a && BigInt(r.blockNumber) <= b)
        .flatMap((r) => r.logs).filter((l: any) => l.address === f.address && l.topics[0] === f.topics[0] && l.topics[2] === f.topics[2]);
    }
    throw new Error("unexpected " + m);
  };
  return { rpc, add, transfer, setHead: (h: bigint) => { head = h; } };
}

async function setup() {
  const db = await openDb();
  const prev = { ...process.env };
  Object.assign(process.env, ENV, { KELDRIN_ADMIN_TOKEN: ADMIN });
  const chain = fakeChain();
  useWalletDeps({ rpc: chain.rpc, verify: (address, message, signature) => verifyMessage({ address: address as `0x${string}`, message, signature: signature as `0x${string}` }) });
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, key: string | null, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as any };
  };
  const admin = (body: unknown) => call("POST", "/v1/internal/guard", ADMIN, body);
  const team = async (name = "Wallet team") => {
    const a = (await admin({ action: "create_account", name, plan: "pilot" })).json.data.account as string;
    const k = (await admin({ action: "create_key", account: a, label: "t" })).json.data.key as string;
    return { a, k };
  };
  /** Connect a fresh test wallet (a throwaway key made for this test only) to the team behind key k. */
  const connect = async (k: string, acct = privateKeyToAccount(generatePrivateKey())) => {
    const ch = await call("POST", "/v1/guard/wallets/challenge", k, { address: acct.address });
    const signature = await acct.signMessage({ message: ch.json.data.message });
    const r = await call("POST", "/v1/guard/wallets", k, { address: acct.address, message: ch.json.data.message, signature });
    return { acct, r, message: ch.json.data.message as string, signature };
  };
  const done = async () => {
    srv.close(); useWalletDeps({ rpc: null, verify: null });
    for (const k of [...Object.keys(ENV), "KELDRIN_ADMIN_TOKEN"]) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
    await db.close();
  };
  return { db, chain, call, admin, team, connect, done };
}

test("wallet limits: one list for the code and the database", () => {
  const sql = readFileSync(new URL("../src/db/migrations/048_guard_wallet_topups.sql", import.meta.url), "utf8");
  assert.match(sql, new RegExp(`p_micros < ${WALLET_MIN_MICROS} OR p_micros > ${WALLET_MAX_MICROS}`));
  assert.match(sql, new RegExp(`removed_at IS NULL\\) >= ${MAX_WALLETS}`));
});

test("challenge: bound to the key and the wallet, exact text, 15 minutes", () => {
  const cfg = guardConfig(ENV)!;
  const w = "0x" + "ab".repeat(20), issued = new Date().toISOString();
  const m = challengeText(cfg, "h1" + "0".repeat(62), w, issued);
  assert.ok(challengeValid(cfg, "h1" + "0".repeat(62), w, m));
  assert.ok(challengeValid(cfg, "h1" + "0".repeat(62), w.toUpperCase().replace("0X", "0x"), m), "address case does not matter");
  assert.equal(challengeValid(cfg, "h2" + "0".repeat(62), w, m), false, "another key");
  assert.equal(challengeValid(cfg, "h1" + "0".repeat(62), "0x" + "cd".repeat(20), m), false, "another wallet");
  assert.equal(challengeValid(cfg, "h1" + "0".repeat(62), w, m.replace("Code: ", "Code: 0")), false, "edited");
  assert.equal(challengeValid(cfg, "h1" + "0".repeat(62), w, m, Date.now() + 16 * 60_000), false, "expired");
  const forged = challengeText(guardConfig({ ...ENV, GUARD_KEY_PEPPER: "q".repeat(40) })!, "h1" + "0".repeat(62), w, issued);
  assert.equal(challengeValid(cfg, "h1" + "0".repeat(62), w, forged), false, "made without keldrin's secret");
});

test("connect: a real signature connects; wrong signer, reused wallet, 4th wallet and other team's removal are refused", async () => {
  const t = await setup();
  try {
    const { k } = await t.team();
    const other = await t.team("Other team");
    assert.equal((await t.call("POST", "/v1/guard/wallets/challenge", null, { address: "0x" + "1".repeat(40) })).status, 401);
    assert.equal((await t.call("POST", "/v1/guard/wallets/challenge", k, { address: "nope" })).status, 400);
    const one = await t.connect(k);
    assert.equal(one.r.status, 200);
    assert.equal(one.r.json.data.address, one.acct.address.toLowerCase());
    // someone else's signature over the same message
    const thief = privateKeyToAccount(generatePrivateKey());
    const ch = await t.call("POST", "/v1/guard/wallets/challenge", other.k, { address: one.acct.address });
    const bad = await t.call("POST", "/v1/guard/wallets", other.k, { address: one.acct.address, message: ch.json.data.message, signature: await thief.signMessage({ message: ch.json.data.message }) });
    assert.equal(bad.json.error.code, "BAD_SIGNATURE");
    // the owner's signature made for team 1 can't connect it to team 2
    assert.equal((await t.call("POST", "/v1/guard/wallets", other.k, { address: one.acct.address, message: one.message, signature: one.signature })).json.error.code, "BAD_CHALLENGE");
    // the real owner signing for team 2 while it is on team 1
    const ch2 = await t.call("POST", "/v1/guard/wallets/challenge", other.k, { address: one.acct.address });
    const taken = await t.call("POST", "/v1/guard/wallets", other.k, { address: one.acct.address, message: ch2.json.data.message, signature: await one.acct.signMessage({ message: ch2.json.data.message }) });
    assert.equal(taken.json.error.code, "WALLET_TAKEN");
    await t.connect(k); await t.connect(k);
    assert.equal((await t.connect(k)).r.json.error.code, "TOO_MANY_WALLETS");
    const list = await t.call("GET", "/v1/guard/wallets", k);
    assert.equal(list.json.data.length, 3);
    assert.equal((await t.call("DELETE", `/v1/guard/wallets/${one.acct.address}`, other.k)).status, 404, "another team can't remove it");
    assert.equal((await t.call("DELETE", `/v1/guard/wallets/${one.acct.address}`, k)).status, 200);
    assert.equal((await t.call("GET", "/v1/guard/wallets", k)).json.data.length, 2);
    // once removed it can join the other team
    const ch3 = await t.call("POST", "/v1/guard/wallets/challenge", other.k, { address: one.acct.address });
    assert.equal((await t.call("POST", "/v1/guard/wallets", other.k, { address: one.acct.address, message: ch3.json.data.message, signature: await one.acct.signMessage({ message: ch3.json.data.message }) })).status, 200);
  } finally { await t.done(); }
});

test("claim: a transfer from a connected wallet to the treasury is credited at once, once; every wrong case is refused", async () => {
  const t = await setup();
  try {
    const { k } = await t.team();
    const { acct } = await t.connect(k);
    const me = acct.address.toLowerCase(), stranger = "0x" + "99".repeat(20);
    const { add, transfer, setHead } = t.chain;
    add(txh(1), 78_400_900n, [transfer(me, TREASURY, 25_000_000n)]); // good: $25
    add(txh(2), 78_400_900n, [transfer(stranger, TREASURY, 25_000_000n)]); // not a connected wallet
    add(txh(3), 78_400_900n, [transfer(me, "0x" + "42".repeat(20), 25_000_000n)]); // not to the treasury
    add(txh(4), 78_400_900n, [transfer(me, TREASURY, 25_000_000n, "0x" + "77".repeat(20))]); // not USDC
    add(txh(5), 78_400_900n, [transfer(me, TREASURY, 4_999_999n)]); // under $5
    add(txh(6), 78_400_900n, [transfer(me, TREASURY, 1_000_000_001n)]); // over $1,000
    add(txh(7), 78_400_900n, [transfer(me, TREASURY, 25_000_000n)], "0x0"); // reverted
    add(txh(8), 78_401_005n, [transfer(me, TREASURY, 25_000_000n)]); // 5 blocks deep only
    add(txh(9), 78_400_900n, [transfer(me, TREASURY, 3_000_000n), transfer(me, TREASURY, 7_000_000n)]); // two parts: $10
    const claim = (n: number | string) => t.call("POST", "/v1/guard/credits/claim", k, { tx: typeof n === "string" ? n : txh(n) });
    assert.equal((await claim("0x12")).status, 400);
    assert.equal((await claim(12)).json.error.code, "NOT_FOUND");
    assert.equal((await claim(2)).json.error.code, "WALLET_NOT_CONNECTED");
    assert.equal((await claim(3)).json.error.code, "NO_TRANSFER");
    assert.equal((await claim(4)).json.error.code, "NO_TRANSFER");
    assert.equal((await claim(5)).json.error.code, "AMOUNT_OUT_OF_RANGE");
    assert.equal((await claim(6)).json.error.code, "AMOUNT_OUT_OF_RANGE");
    assert.equal((await claim(7)).json.error.code, "FAILED");
    assert.equal((await claim(8)).json.error.code, "TOO_NEW", "above the safe block");
    assert.equal((await t.call("GET", "/v1/guard/credits", k)).json.data.balance_usd, "0.00", "nothing credited so far");
    const ok = await claim(1);
    assert.equal(ok.status, 200);
    assert.equal(ok.json.data.credited_usd, "25.00");
    assert.equal((await claim(1)).json.error.code, "RECEIPT_USED", "credited once");
    assert.equal((await claim(txh(1).toUpperCase().replace("0X", "0x"))).json.error.code, "RECEIPT_USED", "case does not matter");
    assert.equal((await claim(9)).json.data.credited_usd, "10.00", "parts of one transfer add up");
    add(txh(10), 78_000_000n, [transfer(me, TREASURY, 25_000_000n)]);
    assert.equal((await claim(10)).json.error.code, "TOO_OLD", "before the robot's start block: never counted, so never claimable");
    // several senders in one transaction: the one connected to this team is credited; two connected ones are refused
    const stranger2 = "0x" + "98".repeat(20);
    add(txh(11), 78_400_900n, [transfer(stranger2, TREASURY, 8_000_000n), transfer(me, TREASURY, 6_000_000n)]);
    assert.equal((await claim(11)).json.error.code, "AMBIGUOUS", "several senders: refused, so nobody's part is left stranded");
    const second = await t.connect(k);
    add(txh(13), 78_400_900n, [transfer(me, TREASURY, 6_000_000n), transfer(second.acct.address.toLowerCase(), TREASURY, 6_000_000n)]);
    assert.equal((await claim(13)).json.error.code, "AMBIGUOUS");
    // a transaction already credited as an x402 top-up can't be credited again through the wallet route
    add(txh(15), 78_400_900n, [transfer(me, TREASURY, 10_000_000n)]);
    await t.db.query("INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, reason, receipt) SELECT 'gcl_x402paidlot01', id, 'paid', 10000000, 'USDC top-up $10.00', $1 FROM guard_accounts LIMIT 1", [txh(15)]);
    assert.equal((await claim(15)).json.error.code, "RECEIPT_USED");
    // a wallet removed from the team can't claim any more
    await t.call("DELETE", `/v1/guard/wallets/${second.acct.address}`, k);
    add(txh(14), 78_400_900n, [transfer(second.acct.address.toLowerCase(), TREASURY, 9_000_000n)]);
    assert.equal((await claim(14)).json.error.code, "WALLET_NOT_CONNECTED");
    setHead(78_401_010n);
    assert.equal((await claim(8)).json.data.credited_usd, "25.00", "deep enough now");
    assert.equal((await t.call("GET", "/v1/guard/credits", k)).json.data.balance_usd, "70.00", "includes the $10 x402 lot made for the reuse check");
    // another team can't claim this team's transfer, even if it knows the hash
    const other = await t.team("Other team");
    assert.equal((await t.call("POST", "/v1/guard/credits/claim", other.k, { tx: txh(1) })).json.error.code, "WALLET_NOT_CONNECTED");
    // Base unreachable: 503, nothing credited
    useWalletDeps({ rpc: async () => { throw new Error("down"); } });
    const down = await claim(20);
    assert.equal(down.status, 503);
    assert.equal(down.json.error.code, "UNAVAILABLE");
  } finally { await t.done(); }
});

test("robot + reconcile: wallet credits are matched against the robot's finalized treasury count; unclaimed transfers show but don't alarm", async () => {
  const t = await setup();
  try {
    const { a, k } = await t.team();
    const { acct } = await t.connect(k);
    const me = acct.address.toLowerCase(), other = "0x" + "55".repeat(20);
    const { add, transfer } = t.chain;
    add(txh(1), 78_400_100n, [transfer(me, TREASURY, 25_000_000n)]);
    add(txh(2), 78_400_200n, [transfer(other, TREASURY, 40_000_000n)]); // nobody claims it
    add(txh(3), 78_400_300n, [transfer(other, TREASURY, 1_000n)]); // dust: counted, never listed as unclaimed
    add(txh(6), 78_400_400n, [transfer(me, TREASURY, 3_000_000n), transfer(me, TREASURY, 7_000_000n)]); // $3 + $7 in one go
    t.chain.setHead(78_401_000n);
    const c1 = await t.call("POST", "/v1/guard/credits/claim", k, { tx: txh(1) });
    assert.equal(c1.status, 200, JSON.stringify(c1.json));
    assert.equal((await t.call("POST", "/v1/guard/credits/claim", k, { tx: txh(6) })).json.data.credited_usd, "10.00");
    let list = (await t.admin({ action: "topups" })).json.data;
    assert.deepEqual(list.map((x: any) => [x.status, x.via]), [["checking", "wallet"], ["checking", "wallet"]], "not counted yet");
    // the robot: every transfer into the treasury up to the finalized block
    assert.equal(await indexTreasury(t.db as never, t.chain.rpc, 78_401_000n), 5);
    assert.equal(await indexTreasury(t.db as never, t.chain.rpc, 78_401_000n), 0, "incremental");
    list = (await t.admin({ action: "topups" })).json.data;
    assert.deepEqual(list.map((x: any) => x.status).sort(), ["matched", "matched", "unclaimed"], "the $3 + $7 claim matches the robot's count");
    assert.deepEqual((await guardHealth(t.db as never)).topups, { mismatch: 0, paid_not_credited: 0 }, "unclaimed is not an alarm");
    // the founder credits the unclaimed transfer by hand (sent from a wallet the team had not connected)
    const hand = await t.admin({ action: "credit_paid", account: a, receipt: txh(2) });
    assert.equal(hand.json.data.credited_usd, "40.00");
    list = (await t.admin({ action: "topups" })).json.data;
    assert.deepEqual(list.map((x: any) => x.status).sort(), ["matched", "matched", "matched"]);
    // a wallet lot the chain does not back turns red after 36 h
    await t.db.query(`INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, reason, receipt, created_at) SELECT 'gcl_forgedwallet01', id, 'paid', 30000000, 'x', $1, now() - interval '2 days' FROM guard_accounts WHERE public_id = $2`, [txh(44), a]);
    await t.db.query(`INSERT INTO guard_wallet_credits (lot_id, receipt, payer, amount_micros, block_number, created_at) SELECT id, $1, $2, 30000000, 1, now() - interval '2 days' FROM guard_credit_lots WHERE public_id = 'gcl_forgedwallet01'`, [txh(44), me]);
    assert.equal((await guardHealth(t.db as never)).topups.mismatch, 1);
    // an unclaimed transfer can be dismissed (e.g. keldrin moving its own money)
    add(txh(5), 78_401_200n, [transfer(other, TREASURY, 60_000_000n)]);
    await indexTreasury(t.db as never, t.chain.rpc, 78_401_500n);
    assert.equal((await t.admin({ action: "dismiss_topup", receipt: txh(5), reason: "keldrin's own transfer" })).status, 200);
    assert.equal((await t.admin({ action: "topups" })).json.data.some((x: any) => x.receipt === txh(5)), false);
    assert.equal((await t.admin({ action: "dismiss_topup", receipt: txh(3), reason: "dust" })).json.error.code, "NO_PAYMENT", "under $5 is not a top-up");
    // a dismissed transfer can't be claimed later by its sender
    add(txh(7), 78_401_600n, [transfer(me, TREASURY, 12_000_000n)]);
    await indexTreasury(t.db as never, t.chain.rpc, 78_401_700n);
    assert.equal((await t.admin({ action: "dismiss_topup", receipt: txh(7), reason: "keldrin's own test" })).status, 200);
    t.chain.setHead(78_402_000n);
    assert.equal((await t.call("POST", "/v1/guard/credits/claim", k, { tx: txh(7) })).json.error.code, "DISMISSED");
    // money records stay append-only
    await assert.rejects(t.db.query("DELETE FROM guard_wallet_credits"));
  } finally { await t.done(); }
});

test("readTreasuryTransfer and scanTreasury: parsing", async () => {
  const c = fakeChain();
  const w = "0x" + "12".repeat(20);
  c.add(txh(1), 10n, [c.transfer(w, TREASURY, 6_000_000n), c.transfer("0x" + "34".repeat(20), TREASURY, 2_000_000n)]);
  c.setHead(78_401_000n);
  assert.equal((await readTreasuryTransfer(c.rpc, txh(1), DIRECT_PAY_TO) as any).code, "TOO_OLD");
  const noSafe = async (m: string, p: unknown[]) => (m === "eth_getBlockByNumber" ? null : c.rpc(m, p));
  assert.equal((await readTreasuryTransfer(noSafe as never, txh(1), DIRECT_PAY_TO) as any).code, "UNAVAILABLE", "no safe block: fail closed");
  c.add(txh(2), 78_400_500n, [c.transfer(w, TREASURY, 6_000_000n), c.transfer("0x" + "34".repeat(20), TREASURY, 2_000_000n)]);
  const r = await readTreasuryTransfer(c.rpc, txh(2), DIRECT_PAY_TO);
  assert.ok(r.ok);
  assert.deepEqual(r.ok && r.senders.map((s) => [s.sender, s.micros]), [[w, 6_000_000n], ["0x" + "34".repeat(20), 2_000_000n]]);
  const s = await scanTreasury(c.rpc, DIRECT_PAY_TO, 1n, 50n, 7n);
  assert.deepEqual(s.map((x) => [x.sender, x.amount_raw, x.log_index]), [[w, 6_000_000n, 0], ["0x" + "34".repeat(20), 2_000_000n, 1]], "every transfer counts, small ones too");
});
