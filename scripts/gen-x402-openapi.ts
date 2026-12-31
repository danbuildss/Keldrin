// Regenerates the /x402/* paths in openapi/keldrin.v1.json from src/api/x402.ts (the single source for prices,
// payee, listing text and examples). Run: npx tsx scripts/gen-x402-openapi.ts
import { readFileSync, writeFileSync } from "node:fs";
import { X402_DOCS, X402_NETWORK, X402_PAY_TO, X402_ROUTES } from "../src/api/x402.ts";

const file = new URL("../openapi/keldrin.v1.json", import.meta.url);
const doc = JSON.parse(readFileSync(file, "utf8"));
for (const k of Object.keys(doc.paths)) if (k.startsWith("/x402/")) delete doc.paths[k];
const errSchema = { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, hint: { type: "string" } } } } };
const opId = (p: string) => "x402" + p.slice(6).split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join("");
for (const [p, r] of Object.entries(X402_ROUTES)) {
  const usd = r.price.slice(1);
  const amount = String(Math.round(Number(usd) * 1e6));
  doc.paths[p] = {
    get: {
      operationId: opId(p),
      summary: `${r.name} (${r.price} USDC on Base, x402; listed on Agentic Market)`,
      description: `${r.description} Same answer as the free route ${r.free}. Settled by Coinbase's CDP facilitator; Live; if the payment setup is ever switched off it answers 503 X402_NOT_CONFIGURED (nothing charged).`,
      externalDocs: { url: X402_DOCS },
      "x-payment-info": { price: usd, currency: "USDC", network: X402_NETWORK, scheme: "exact", x402Version: 2, amount, asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", payTo: X402_PAY_TO, facilitator: "Coinbase CDP", free_alternative: r.free },
      ...(r.token === "none" ? {} : { parameters: [{ name: "token", in: "query", required: r.token === "required", schema: { type: "string" }, example: "NVDAc", description: "Tokenized stock: exact symbol such as NVDAc, the ticker NVDA, or the contract address" }, ...(p === "/x402/agent/asset-check" ? [{ name: "amount_usd", in: "query", required: false, schema: { type: "string", pattern: "^\\d+(\\.\\d{1,6})?$" }, example: "250", description: "Optional planned buy size in US dollars, compared with the main pool's 2% buy depth" }] : [])] }),
      responses: {
        "200": { description: "Complete answer (charged once; PAYMENT-RESPONSE header holds the settlement receipt)", content: { "application/json": { example: r.example } } },
        "402": { description: `Payment required (x402 v2): terms in the PAYMENT-REQUIRED header (base64 JSON, repeated in the body), with the resource and the Bazaar discovery extension. scheme exact, ${X402_NETWORK}, USDC amount ${amount}.`, headers: { "payment-required": { schema: { type: "string" }, description: "Base64 JSON with the x402 payment requirements" } } },
        "400": { description: "Error (never charged)", content: { "application/json": { schema: errSchema } } },
        "503": { description: "Error (never charged)", content: { "application/json": { schema: errSchema } } },
      },
    },
  };
}
writeFileSync(file, JSON.stringify(doc, null, 2) + "\n");
console.log("x402 paths:", Object.keys(X402_ROUTES).join(", "));
