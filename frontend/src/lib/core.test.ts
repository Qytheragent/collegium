import assert from "node:assert/strict";
import { test } from "node:test";
import { betterBy, checkJsonl, formatUnits, messages, parseUnits, queryHash, sealToVault, sharePct } from "./core.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const lines = (n: number) => enc(Array.from({ length: n }, (_, i) => JSON.stringify({ q: `q${i}`, a: `a${i}` })).join("\n") + "\n");

test("queryHash is 0x + sha256 of the UTF-8 question", async () => {
  assert.equal(await queryHash("abc"), "0xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("messages match the backend's exact wording", () => {
  const m = messages("Collegium", "0xABCdef0000000000000000000000000000000001", 31337);
  assert.equal(m.upload(0n, "ff"), "Collegium: upload training data for model 0 on contract 0xabcdef0000000000000000000000000000000001 (chain 31337). File sha256 ff");
  assert.equal(m.train(3, 99), "Collegium: start a training round of model 3 on contract 0xabcdef0000000000000000000000000000000001 (chain 31337) at 99");
  assert.match(m.test(1, "aa", "grpo"), /set the hidden test set of model 1 .*\. Sealed file sha256 aa\. Trainer grpo$/);
  assert.match(m.remove(1, 5), /delete my waiting training data for model 1 .* at 5$/);
});

test("sealed hidden test opens with the vault's unseal (backend code)", async () => {
  // Load the backend's real unseal with a known box secret.
  Object.assign(process.env, {
    CONTRACT: "0x0000000000000000000000000000000000000001", CODE_HASH: "0x" + "11".repeat(32), DATA_KEY: "22".repeat(32),
    VAULT_PRIVATE_KEY: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d", BOX_SECRET_KEY: "33".repeat(32),
    DATA_DIR: (await import("node:os")).tmpdir() + "/fe-test-" + Date.now(),
    ABI_PATH: new URL("../../../backend/contracts/artifacts/contracts/Collegium.sol/Collegium.json", import.meta.url).pathname.replace(/^\/(\w:)/, "$1"),
  });
  const core = await import(new URL("../../../backend/api/src/core.mjs", import.meta.url).href);
  const sealed = sealToVault(enc("hidden"), core.boxKey);
  assert.equal(core.unseal(Buffer.from(sealed)).toString(), "hidden");
});

test("jsonl check names the first bad line and the limits", () => {
  assert.equal(checkJsonl(lines(5)), 5);
  assert.throws(() => checkJsonl(lines(4)), /5 to 20,000/);
  assert.throws(() => checkJsonl(lines(501), 500), /5 to 500/);
  assert.throws(() => checkJsonl(enc('{"q":"a","a":"b"}\n'.repeat(5) + "{bad\n")), /Line 6 is not valid JSON/);
});

test("amounts: exact formatting and parsing", () => {
  assert.equal(formatUnits(100000000000000n, 18), "0.0001");
  assert.equal(formatUnits(1234567890n, 6, 2), "1,234.56");
  assert.equal(formatUnits(1n, 18), "<0.000001");
  assert.equal(parseUnits("0.0001", 18), 100000000000000n);
  assert.equal(parseUnits("2", 6), 2000000n);
  assert.throws(() => parseUnits("0.1234567", 6), /6 decimals/);
  assert.throws(() => parseUnits("abc", 6));
});

test("betterBy and sharePct", () => {
  assert.equal(betterBy(1, 2132, 1283), 40);
  assert.equal(betterBy(0, 0, 0), null);
  assert.equal(sharePct(373n, 1000n), 37.3);
  assert.equal(sharePct(1n, 0n), 0);
});
