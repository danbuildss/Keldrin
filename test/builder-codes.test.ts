import { test } from "node:test";
import assert from "node:assert/strict";
import { channelOf, decodeBuilderCodes, paymentHeaderChannel } from "../src/pipeline/builderCodes.ts";

// vAPI integration (2027-01-01): builder codes on x402 settlement transactions (ERC-8021 data suffix)
const MARK = "80218021802180218021802180218021";
const hex = (s: string) => Buffer.from(s, "latin1").toString("hex");

// the tail of two real keldrin settlements on Base: 0xe5e2213c… (Bankr, schema 0) and 0x034c2661… (direct, schema 2)
const SCHEMA0 = "0x" + "00".repeat(19) + hex("bc_i85qhgg2") + "0b00" + MARK;
const SCHEMA2 = "0xa9059cbb" + "a36161" + "6b" + hex("bc_51yh7k8a") + "6177" + "6a" + hex("cdp_facil1") + "6173" + "81" + "6b" + hex("bc_jght1wny");

test("decodes ERC-8021 schema 0 and schema 2 suffixes from real keldrin settlements", () => {
  assert.deepEqual(decodeBuilderCodes(SCHEMA0), { schema: 0, app: "bc_i85qhgg2", wallet: null, services: [] });
  const body = SCHEMA2.slice(10);
  const len = (body.length / 2).toString(16).padStart(4, "0");
  assert.deepEqual(decodeBuilderCodes(SCHEMA2 + len + "02" + MARK), { schema: 2, app: "bc_51yh7k8a", wallet: "cdp_facil1", services: ["bc_jght1wny"] });
});

test("a vAPI payment: the service code vapi maps to the vapi channel", () => {
  const map = "a2" + "6161" + "6b" + hex("bc_51yh7k8a") + "6173" + "82" + "64" + hex("vapi") + "6b" + hex("bc_jght1wny");
  const c = decodeBuilderCodes("0x1234" + map + (map.length / 2).toString(16).padStart(4, "0") + "02" + MARK);
  assert.deepEqual(c?.services, ["vapi", "bc_jght1wny"]);
  assert.equal(channelOf(c?.services), "vapi");
  assert.equal(channelOf(["bc_jght1wny"]), null, "an unknown code names no channel");
  assert.equal(channelOf([]), null);
});

test("no suffix, a bad length or broken CBOR is null, never a guess", () => {
  assert.equal(decodeBuilderCodes("0xa9059cbb" + "00".repeat(64)), null);
  assert.equal(decodeBuilderCodes("0x" + "ff02" + MARK), null, "length longer than the data");
  assert.equal(decodeBuilderCodes("0x" + "ff" + "0001" + "02" + MARK), null, "not a CBOR map");
  assert.equal(decodeBuilderCodes("0x" + "07" + "01" + MARK), null, "unknown schema");
  assert.equal(decodeBuilderCodes(""), null);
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
