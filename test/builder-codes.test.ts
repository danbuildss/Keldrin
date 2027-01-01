import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeBuilderCodeSuffix, parseBuilderCodeSuffixFromCalldata } from "@x402/extensions/builder-code";
import { channelOf, decodeBuilderCodes, paymentHeaderChannel } from "../src/pipeline/builderCodes.ts";

// vAPI integration (2027-01-01): builder codes on x402 settlement transactions (ERC-8021 data suffix)
const MARK = "80218021802180218021802180218021";
const hex = (s: string) => Buffer.from(s, "latin1").toString("hex");
const P = parseBuilderCodeSuffixFromCalldata as never;
const withCall = (suffix: string) => "0xa9059cbb" + "00".repeat(64) + suffix.replace(/^0x/, "");

test("schema 0 (a real Bankr settlement, 0xe5e2213c…): every code is read as a service code", () => {
  assert.deepEqual(decodeBuilderCodes("0x" + "00".repeat(19) + hex("bc_i85qhgg2") + "0b00" + MARK, P), { schema: 0, app: null, wallet: null, services: ["bc_i85qhgg2"] });
  assert.equal(channelOf((decodeBuilderCodes("0x00" + hex("vapi") + "0400" + MARK, P) as any).services), "vapi", "a schema-0 code list that names vapi counts as vAPI");
});

test("schema 2 (what Coinbase's facilitator writes), read by the official parser, including the settlement metadata map", () => {
  const real = encodeBuilderCodeSuffix({ a: "bc_51yh7k8a", w: "cdp_facil1", s: ["bc_jght1wny"] } as never);
  assert.deepEqual(decodeBuilderCodes(withCall(real), P), { schema: 2, app: "bc_51yh7k8a", wallet: "cdp_facil1", services: ["bc_jght1wny"] });
  const withMeta = encodeBuilderCodeSuffix({ a: "bc_51yh7k8a", s: ["vapi"], m: { n: 5, k: { x: "y" } } } as never);
  const c = decodeBuilderCodes(withCall(withMeta), P) as any;
  assert.deepEqual(c.services, ["vapi"], "an m map with numbers and nested maps does not hide the vapi code");
  assert.equal(channelOf(c.services), "vapi");
});

test("no marker is null (no codes); a marker with a broken suffix is 'undecodable', never a guess", () => {
  assert.equal(decodeBuilderCodes("0xa9059cbb" + "00".repeat(64), P), null);
  assert.equal(decodeBuilderCodes("", P), null);
  assert.equal(decodeBuilderCodes("0x" + "ff02" + MARK, P), "undecodable", "schema 2 that doesn't parse");
  assert.equal(decodeBuilderCodes("0x" + "ff" + "0001" + "02" + MARK, P), "undecodable");
  assert.equal(decodeBuilderCodes("0x" + "ffff" + "07" + MARK, P), "undecodable", "unknown schema");
  assert.equal(decodeBuilderCodes("0x" + "ff" + "2000" + MARK, P), "undecodable", "schema 0 length longer than the data");
  assert.equal(decodeBuilderCodes("0x" + hex("a b") + "0300" + MARK, P), "undecodable", "schema 0 code with a space");
  assert.equal(decodeBuilderCodes("0x" + MARK, P), "undecodable", "marker only");
  assert.deepEqual(decodeBuilderCodes("0x" + "ff" + "0000" + MARK, P), { schema: 0, app: null, wallet: null, services: [] }, "schema 0 with no codes is valid: no channel");
  assert.equal(decodeBuilderCodes("0x00" + "02" + MARK, P, ), "undecodable");
  assert.equal(decodeBuilderCodes("0x" + "aa" + "0002" + MARK, (() => { throw new Error("boom"); }) as never), "undecodable", "a parser error is caught");
});

test("channelOf: only known codes name a channel", () => {
  assert.equal(channelOf(["bc_jght1wny"]), null);
  assert.equal(channelOf([]), null);
  assert.equal(channelOf(["VAPI"]), "vapi");
});

test("the payment header's builder codes name the channel; junk headers name none", () => {
  const h = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
  assert.equal(paymentHeaderChannel(h({ x402Version: 2, extensions: { "builder-code": { info: { a: "bc_51yh7k8a", s: ["vapi"] } } } })), "vapi");
  assert.equal(paymentHeaderChannel(h({ x402Version: 2, extensions: { "builder-code": { info: { s: ["someone"] } } } })), null);
  assert.equal(paymentHeaderChannel(h({ x402Version: 2 })), null);
  assert.equal(paymentHeaderChannel("not base64 json"), null);
  assert.equal(paymentHeaderChannel(undefined), null);
  assert.equal(paymentHeaderChannel("A".repeat(20_000)), null, "oversized header is ignored");
});
