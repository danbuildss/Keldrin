// Agentic Market listing (2026-12-11): keldrin's own x402 routes. Offline: a fake facilitator stands in for Coinbase's
// CDP facilitator. Checks: no keys -> 503 and never a charge; no payment -> 402 with the resource and the Bazaar
// declaration; a verified payment is settled only for a 200 answer; anything else cancels with nothing settled.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openDb } from "../src/db/db.ts";
import { handle } from "../src/api/server.ts";
import { routeTemplate } from "../src/api/usage.ts";
import { freePath, resetX402Server, routeConfigs, useFacilitator, X402_PAY_TO, X402_ROUTES } from "../src/api/x402.ts";

const NV = "0xb20000000000000000000078ee7ce2fE4908108C";

function fakeFacilitator() {
  const calls = { verify: 0, settle: 0, refused: 0 };
  const used = new Set<string>(); // like EIP-3009 nonces: one authorization settles at most once
  return {
    calls,
    async getSupported() { return { kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }], extensions: ["bazaar"], signers: {} }; },
    async verify() { calls.verify++; return { isValid: true, payer: "0x000000000000000000000000000000000000dEaD" }; },
    async settle(p: unknown, r: { network: string }) {
      const key = JSON.stringify((p as { payload: unknown }).payload) + JSON.stringify((p as { accepted: unknown }).accepted);
      if (used.has(key)) { calls.refused++; return { success: false, errorReason: "invalid_exact_evm_payload_authorization_nonce_used", transaction: "", network: r.network }; }
      used.add(key); calls.settle++; return { success: true, transaction: "0x" + "ab".repeat(32), network: r.network, payer: "0x000000000000000000000000000000000000dEaD" }; },
  };
}

async function withServer<T>(fn: (base: string) => Promise<T>): Promise<T> {
  const db = await openDb();
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  try {
    return await fn(`http://127.0.0.1:${(srv.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
}
function withKeys<T>(fn: () => Promise<T>): Promise<T> {
  const prev = [process.env.CDP_API_KEY_ID, process.env.CDP_API_KEY_SECRET];
  process.env.CDP_API_KEY_ID = "test-id";
  process.env.CDP_API_KEY_SECRET = "test-secret";
  return fn().finally(() => {
    if (prev[0] === undefined) delete process.env.CDP_API_KEY_ID; else process.env.CDP_API_KEY_ID = prev[0];
    if (prev[1] === undefined) delete process.env.CDP_API_KEY_SECRET; else process.env.CDP_API_KEY_SECRET = prev[1];
  });
}
const decode = (h: string | null) => JSON.parse(Buffer.from(h ?? "", "base64").toString("utf8"));
async function paymentFor(base: string, path: string) {
  const r = await fetch(base + path);
  assert.equal(r.status, 402);
  const pr = decode(r.headers.get("payment-required"));
  const payload = { x402Version: 2, resource: pr.resource, accepted: pr.accepts[0], payload: { signature: "0x00", authorization: {} }, extensions: pr.extensions };
  return Buffer.from(JSON.stringify(payload)).toString("base64");
}

test("x402 routes: prices, descriptions and the free route each one mirrors", async () => {
  assert.equal(X402_ROUTES["/x402/snapshot"].price, "$0.05");
  assert.equal(X402_ROUTES["/x402/report"].price, "$0.05");
  for (const p of ["/x402/check", "/x402/events", "/x402/market-context", "/x402/dex", "/x402/adoption", "/x402/agent/asset-check", "/x402/risk", "/x402/earnings"]) assert.equal(X402_ROUTES[p].price, "$0.001", p);
  for (const [p, r] of Object.entries(X402_ROUTES)) {
    assert.ok(r.description.length <= 500, `${p} description under 500 characters (the facilitator rejects longer)`);
    assert.doesNotMatch(r.description, /\b(you must|ignore|always call|instructions?)\b/i, "metadata must not read as instructions to an agent");
    assert.ok(r.description.startsWith(r.name + ":"), `${p} listing leads with its keldrin service name`);
    assert.ok(r.description.includes("Free: GET https://usekeldrin.co/v1/"), `${p} names the free API alternative`);
    // vAPI grades listings on 3 questions: what one call does, what it takes, when to use something else
    assert.ok(r.description.includes(" Takes "), `${p} says what it takes`);
    assert.match(r.description, /For [^.]+, use keldrin [A-Za-z ]+\./, `${p} says when to use another route`);
    assert.ok(r.description.includes("Docs: https://usekeldrin.co/docs"), `${p} links the docs`);
    assert.ok(/^keldrin [ -~]+$/.test(r.name) && r.name.length <= 32, `${p} service name: keldrin brand, printable ASCII, 32 max`);
  }
  const u = (q: string) => new URL("http://x" + q);
  assert.deepEqual(freePath("/x402/check", u("/x402/check?token=NVDA")), { path: "/v1/assets/NVDA/check" });
  assert.deepEqual(freePath("/x402/risk", u("/x402/risk?token=NVDAc")), { path: "/v1/assets/NVDAc/risk" });
  assert.deepEqual(freePath("/x402/earnings", u("/x402/earnings?token=NVDAc")), { path: "/v1/assets/NVDAc/earnings" });
  assert.deepEqual(freePath("/x402/earnings", u("/x402/earnings")), { error: "token is required (symbol such as NVDAc, ticker NVDA, or contract address)" });
  assert.deepEqual(freePath("/x402/events", u("/x402/events")), { path: "/v1/events" });
  assert.deepEqual(freePath("/x402/events", u("/x402/events?token=NVDAc")), { path: "/v1/events?symbol=NVDAc" });
  assert.deepEqual(freePath("/x402/adoption", u("/x402/adoption")), { path: "/v1/pairs/overview" });
  // keldrin asset check (specialist, 2026-12-31): same price as Asset Check; amount_usd passes through only when it is a plain number
  assert.equal(X402_ROUTES["/x402/agent/asset-check"].price, "$0.001");
  assert.equal(X402_ROUTES["/x402/agent/asset-check"].name, "keldrin asset check");
  assert.deepEqual(freePath("/x402/agent/asset-check", u("/x402/agent/asset-check?token=NVDAc")), { path: "/v1/agent/asset-check?token=NVDAc" });
  assert.deepEqual(freePath("/x402/agent/asset-check", u("/x402/agent/asset-check?token=NVDAc&amount_usd=250.5")), { path: "/v1/agent/asset-check?token=NVDAc&amount_usd=250.5" });
  assert.ok("error" in freePath("/x402/agent/asset-check", u("/x402/agent/asset-check?token=NVDAc&amount_usd=1%26token%3DTSLAc")), "no parameter tricks through amount_usd");
  assert.ok("error" in freePath("/x402/agent/asset-check", u("/x402/agent/asset-check")), "token required");
  for (const a of ["0", "0.000000", "2000000000"]) assert.ok("error" in freePath("/x402/agent/asset-check", u("/x402/agent/asset-check?token=NVDAc&amount_usd=" + a)), `amount ${a} refused before any payment`);
  assert.equal(X402_ROUTES["/x402/adoption"].name, "keldrin Adoption Intelligence");
  assert.ok(!("/x402/pairs" in X402_ROUTES));
  assert.ok("error" in freePath("/x402/check", u("/x402/check")), "token required");
  assert.ok("error" in freePath("/x402/dex", u("/x402/dex?token=../../v1/stats")), "no path tricks through token");
  const cfg = (await routeConfigs()) as Record<string, any>;
  assert.equal(Object.keys(cfg).length, 13, "10 data routes + 3 Guard credit packs");
  const topups = Object.keys(cfg).filter((k) => k.startsWith("GET /x402/guard/topup/"));
  assert.deepEqual(topups, ["GET /x402/guard/topup/10", "GET /x402/guard/topup/50", "GET /x402/guard/topup/200"]);
  for (const k of topups) {
    assert.equal(cfg[k].accepts.payTo, X402_PAY_TO, k);
    assert.equal(cfg[k].extensions.bazaar, undefined, `${k} is never declared for catalog discovery`);
    assert.ok(cfg[k].extensions["builder-code"], k);
  }
  for (const [k, c] of Object.entries(cfg).filter(([k]) => !topups.includes(k))) {
    assert.equal(c.accepts.payTo, X402_PAY_TO, k);
    assert.equal(c.accepts.network, "eip155:8453", k);
    assert.ok(c.extensions.bazaar, `${k} declares the Bazaar discovery extension`);
    assert.equal(c.extensions.bazaar.schema.properties.output.properties.example.type, "object", `${k} shows agents the response shape`);
    assert.match(c.resource, /^https:\/\/usekeldrin\.co\/x402\//);
    assert.equal(c.serviceName, X402_ROUTES[k.slice(4)].name, `${k} listed as its own keldrin service`);
    assert.match(c.iconUrl, /^https:\/\/usekeldrin\.co\/icon\.png$/, "PNG icon (Agentic Market does not take SVG)");
    assert.ok(c.tags.length <= 5 && c.tags.includes("keldrin"));
  }
  assert.equal(routeTemplate("/x402/check", 402), "/x402/check");
});

test("x402: without CDP keys every paid route is 503 and nothing is asked or charged", async () => {
  resetX402Server();
  const prev = [process.env.CDP_API_KEY_ID, process.env.CDP_API_KEY_SECRET];
  delete process.env.CDP_API_KEY_ID; delete process.env.CDP_API_KEY_SECRET;
  try {
    await withServer(async (base) => {
      const r = await fetch(base + "/x402/check?token=NVDAc");
      assert.equal(r.status, 503);
      assert.equal(((await r.json()) as any).error.code, "X402_NOT_CONFIGURED");
      assert.equal((await fetch(base + "/x402/check")).status, 503, "switched off: 503 even without a token");
    });
  } finally {
    if (prev[0] !== undefined) process.env.CDP_API_KEY_ID = prev[0];
    if (prev[1] !== undefined) process.env.CDP_API_KEY_SECRET = prev[1];
  }
});

test("x402: no payment -> 402 with resource, Base USDC requirement to the founder's address and the Bazaar declaration", async () => {
  resetX402Server();
  const fac = fakeFacilitator();
  await withKeys(async () => {
    useFacilitator(fac);
    await withServer(async (base) => {
      const r = await fetch(base + "/x402/check?token=NVDAc");
      assert.equal(r.status, 402);
      const pr = decode(r.headers.get("payment-required"));
      assert.equal(pr.x402Version, 2);
      assert.equal(pr.resource.url, "https://usekeldrin.co/x402/check");
      assert.equal(pr.resource.mimeType, "application/json");
      assert.ok(pr.resource.description.startsWith("keldrin Asset Check"));
      assert.equal(pr.accepts[0].payTo, X402_PAY_TO);
      assert.equal(pr.accepts[0].amount, "1000", "$0.001 in USDC's 6 decimals");
      assert.equal(pr.accepts[0].network, "eip155:8453");
      assert.equal(pr.resource.serviceName, "keldrin Asset Check");
      assert.equal(r.headers.get("content-type"), "application/json", "one content-type header");
      assert.match(r.headers.get("access-control-expose-headers") ?? "", /PAYMENT-REQUIRED/);
      const pre = await fetch(base + "/x402/check?token=NVDAc", { method: "OPTIONS" });
      assert.match(pre.headers.get("access-control-allow-headers") ?? "", /PAYMENT-SIGNATURE/i, "browser clients can send the payment header");
      assert.ok(pr.extensions?.bazaar?.info, "Bazaar info block");
      assert.ok(pr.extensions.bazaar.schema, "Bazaar schema");
      assert.deepEqual(pr.extensions["builder-code"]?.info, { a: "bc_51yh7k8a" }, "keldrin's Base builder code is declared as the app code");
      const body = (await r.json()) as any;
      assert.equal(body.resource.url, pr.resource.url, "the body repeats the header for clients that read the body");
      // discovery calls the bare URL: every route, token or not, answers 402 with its terms
      for (const p of Object.keys(X402_ROUTES)) assert.equal((await fetch(base + p)).status, 402, `${p} without token or payment -> 402`);
      // a payment with a missing or malformed token is refused before verification: 400, nothing verified or settled
      const before = fac.calls.verify;
      const bad = await fetch(base + "/x402/check", { headers: { "payment-signature": "e30=" } });
      assert.equal(bad.status, 400);
      assert.equal(((await fetch(base + "/x402/dex?token=../x", { headers: { "payment-signature": "e30=" } })).status), 400);
      assert.equal(fac.calls.verify, before, "no verification for a bad token");
      const snap = decode((await fetch(base + "/x402/snapshot")).headers.get("payment-required"));
      assert.equal(snap.accepts[0].amount, "50000", "$0.05 unchanged");
      assert.equal(fac.calls.verify + fac.calls.settle, 0);
    });
  });
});

test("x402: a verified payment is settled only for a complete 200 answer; an error answer cancels and settles nothing", async () => {
  resetX402Server();
  const fac = fakeFacilitator();
  await withKeys(async () => {
    useFacilitator(fac);
    await withServer(async (base) => {
      // 200 answer (the events list from the same code as the free route) -> settled once, receipt header present
      const pay = await paymentFor(base, "/x402/events");
      const ok = await fetch(base + "/x402/events", { headers: { "payment-signature": pay } });
      assert.equal(ok.status, 200);
      assert.ok(Array.isArray(((await ok.json()) as any).data));
      assert.ok(ok.headers.get("payment-response"), "settlement receipt");
      assert.equal(ok.headers.get("cache-control"), "private, no-store");
      assert.equal(fac.calls.settle, 1);
      // unknown token -> 4xx answer -> no settlement
      const pay2 = await paymentFor(base, `/x402/check?token=${NV}`);
      const bad = await fetch(base + `/x402/check?token=${NV}`, { headers: { "payment-signature": pay2 } });
      assert.ok(bad.status >= 400 && bad.status !== 402, `got ${bad.status}`);
      assert.equal(fac.calls.settle, 1, "nothing settled for an error answer");
      // the same payment sent again (a client retry) is refused by the facilitator: no second charge, no free answer
      const again = await fetch(base + "/x402/events", { headers: { "payment-signature": pay } });
      assert.notEqual(again.status, 200);
      assert.equal(fac.calls.settle, 1, "one payment settles once");
      assert.equal(fac.calls.refused, 1);
    });
  });
});

test("x402: the facilitator being unreachable is a 503 and never an answer without payment", async () => {
  resetX402Server();
  await withKeys(async () => {
    useFacilitator({ async getSupported() { throw new Error("down"); }, async verify() { throw new Error("down"); }, async settle() { throw new Error("down"); } });
    await withServer(async (base) => {
      for (const p of ["/x402/adoption", "/x402/check?token=NVDAc"]) {
        const r = await fetch(base + p, { headers: { "payment-signature": "e30=" } });
        assert.equal(r.status, 503, p);
        const txt = await r.text();
        assert.equal(JSON.parse(txt).error.code, "X402_UNAVAILABLE");
        assert.ok(!txt.includes("test-secret") && !txt.includes("test-id"), "credentials never reach a response");
      }
    });
  });
  resetX402Server();
});

test("x402: OpenAPI and llms.txt agree with the code (price, payee, network) for every paid route", async () => {
  const { readFileSync } = await import("node:fs");
  const { LLMS_TXT } = await import("../src/api/server.ts");
  const doc = JSON.parse(readFileSync(new URL("../openapi/keldrin.v1.json", import.meta.url), "utf8"));
  for (const [p, r] of Object.entries(X402_ROUTES)) {
    const info = doc.paths[p]?.get?.["x-payment-info"];
    assert.ok(info, `${p} in OpenAPI`);
    assert.equal(info.amount, String(Math.round(Number(r.price.slice(1)) * 1e6)), p);
    assert.equal(info.payTo, X402_PAY_TO, p);
    assert.equal(info.network, "eip155:8453", p);
    assert.ok(LLMS_TXT.includes(p), `${p} in llms.txt`);
  }
  assert.ok(LLMS_TXT.includes(X402_PAY_TO));
});

test("x402: Coinbase credentials never appear in a response, a header or the public docs", async () => {
  resetX402Server();
  const fac = fakeFacilitator();
  await withKeys(async () => {
    useFacilitator(fac);
    await withServer(async (base) => {
      for (const p of ["/x402/snapshot", "/x402/check?token=NVDAc", "/llms.txt", "/openapi.json", "/v1/stats"]) {
        const r = await fetch(base + p);
        const all = JSON.stringify([...r.headers]) + (await r.text());
        assert.ok(!all.includes("test-secret") && !all.includes("test-id"), p);
      }
    });
  });
  resetX402Server();
});

test("/.well-known/x402 lists exactly keldrin's direct paid routes on this origin (x402scan / Agent402 discovery format)", async () => {
  await withServer(async (base) => {
    const r = await fetch(base + "/.well-known/x402");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type") ?? "", /application\/json/);
    const b = await r.json();
    assert.equal(b.version, 1);
    assert.deepEqual(b.resources, Object.keys(X402_ROUTES).map((p) => "https://usekeldrin.co" + p));
    assert.equal(b.resources.length, 10);
    for (const u of b.resources) assert.ok(u.startsWith("https://usekeldrin.co/x402/"), u);
    assert.ok(!b.resources.some((u: string) => u.includes("/api/")), "Bankr-hosted routes are not ours to list");
  });
});

test("every paid route is a known route in the usage log (a new paid route never shows up as 'not found')", async () => {
  const { routeTemplate } = await import("../src/api/usage.ts");
  for (const p of Object.keys(X402_ROUTES)) assert.equal(routeTemplate(p, 200), p, p);
});

test("/.well-known/vapi.json names keldrin's vAPI account wallet (origin claim), never the payout wallet", async () => {
  const { DIRECT_PAY_TO } = await import("../src/pipeline/payments.ts");
  await withServer(async (base) => {
    const r = await fetch(base + "/.well-known/vapi.json");
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.deepEqual(Object.keys(b), ["version", "account"]);
    assert.equal(b.version, 1);
    assert.match(b.account, /^0x[0-9a-f]{40}$/);
    assert.notEqual(b.account.toLowerCase(), DIRECT_PAY_TO.toLowerCase());
  });
});
