import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

Object.assign(process.env, {
  CONTRACT: "0x0000000000000000000000000000000000000001",
  VAULT_PRIVATE_KEY: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  CODE_HASH: "0x" + "11".repeat(32), DATA_KEY: "22".repeat(32), BOX_SECRET_KEY: "33".repeat(32),
  DATA_DIR: mkdtempSync(join(tmpdir(), "vault-test-")),
});
const { checkJsonl, seal, open, sealTo, unseal, clientIp } = await import("../src/core.mjs");

test("client ip behind proxies", () => {
  assert.equal(clientIp("127.0.0.1", "203.0.113.9, 127.0.0.1", false), "127.0.0.1");
  assert.equal(clientIp("127.0.0.1", "203.0.113.9, 127.0.0.1", true), "203.0.113.9");
  assert.equal(clientIp("127.0.0.1", "6.6.6.6, 203.0.113.9, 10.0.0.2", true), "203.0.113.9"); // spoofed left entry ignored
  assert.equal(clientIp("127.0.0.1", undefined, true), "127.0.0.1");
});
const { score } = await import("../src/worker.mjs");

const lines = (n, f = (i) => JSON.stringify({ q: `q${i}`, a: `a${i}` })) => Buffer.from(Array.from({ length: n }, (_, i) => f(i)).join("\n") + "\n");

test("jsonl: accepts 5+ valid lines, names the first bad line", () => {
  assert.equal(checkJsonl(lines(5)), 5);
  assert.throws(() => checkJsonl(lines(4)), /5 to 20,000/);
  assert.throws(() => checkJsonl(lines(6, (i) => (i === 3 ? "{bad" : JSON.stringify({ q: "x", a: "y" })))), /line 4 is not valid JSON/);
  assert.throws(() => checkJsonl(lines(6, () => JSON.stringify({ q: "x", a: "" }))), /line 1 needs/);
  assert.throws(() => checkJsonl(Buffer.from([0xff, 0xfe, 0x00])), /UTF-8/);
});

test("jsonl for reward training: every answer is a trading call with the real move and funding", () => {
  const trade = (a) => lines(5, () => JSON.stringify({ q: "SOL-USD perp, price 142", a }));
  assert.equal(checkJsonl(trade("LONG. Next 4h: +2.10%, funding -0.0030%."), 20000, "grpo"), 5);
  assert.equal(checkJsonl(trade("FLAT. Next 4h: -0.4%, funding 0.0010%"), 20000, "grpo"), 5);
  assert.throws(() => checkJsonl(trade("BUY. Next 4h: +1%, funding 0%."), 20000, "grpo"), /line 1: "a" must look like/);
  assert.throws(() => checkJsonl(lines(5), 20000, "grpo"), /LONG, SHORT or FLAT/);
});

test("storage round-trips and is not plaintext on disk", async () => {
  const p = join(process.env.DATA_DIR, "x.bin");
  seal(p, Buffer.from("secret answers"));
  assert.equal(open(p).toString(), "secret answers");
  const { readFileSync } = await import("node:fs");
  assert.ok(!readFileSync(p).includes("secret"));
});

test("score: total improvement split by Shapley value; useless data earns nothing", () => {
  const r = score({ prev_loss: 2.0, full_loss: 1.2, shapley: { a: 0.6, b: 0.2, c: -0.05 } });
  assert.deepEqual(r, [{ account: "a", improvementMicro: 600000n }, { account: "b", improvementMicro: 200000n }]);
  assert.deepEqual(score({ prev_loss: 1.0, full_loss: 1.3, shapley: { a: -0.3 } }), []); // round made it worse
  // Monte-Carlo estimates need not sum to the total: shares are rescaled to it
  assert.deepEqual(score({ prev_loss: 2.0, full_loss: 1.0, shapley: { a: 0.3, b: 0.1 } }),
    [{ account: "a", improvementMicro: 750000n }, { account: "b", improvementMicro: 250000n }]);
});

test("sealed box: what a creator seals to box_key opens only in the vault", () => {
  const sealed = sealTo(Buffer.from('{"q":"x","a":"y"}'));
  assert.equal(unseal(sealed).toString(), '{"q":"x","a":"y"}');
  sealed[40] ^= 1;
  assert.equal(unseal(sealed), null);
  assert.throws(() => checkJsonl(lines(501), 500), /5 to 500/);
});

test("vast: rents the cheapest offer that accepts, waits for SSH, destroys on failure", async () => {
  const { rent } = await import("../src/vast.mjs");
  const calls = [], said = [];
  const statuses = [null, "loading", "running"];
  const api = async (method, path, body) => {
    calls.push(`${method} ${path}`);
    if (path === "/bundles/") return { offers: [{ id: 7, gpu_name: "RTX 3060", dph_total: 0.0619 }, { id: 8, gpu_name: "RTX 3090", dph_total: 0.2 }] };
    if (path === "/asks/7/") throw new Error("offer taken");
    if (path === "/asks/8/") return { success: true, new_contract: 42 };
    if (path === "/instances/42/" && method === "GET") { const s = statuses.shift(); return { instances: { actual_status: s, ssh_host: "h", ssh_port: 22 } }; }
    if (method === "DELETE") return { success: true };
  };
  const opts = { maxDph: 0.5, minGpuRamMb: 12000, image: "img" };
  const m = await rent(api, opts, (l) => said.push(l), { sleep: async () => {} });
  assert.deepEqual([m.id, m.gpu, m.host, m.port], [42, "RTX 3090", "h", 22]);
  assert.deepEqual(said, ["rented RTX 3090 at $0.200/hour (instance 42)", "machine status: loading", "machine status: running"]);
  await m.destroy();
  assert.equal(said.at(-1), "machine 42 destroyed");

  statuses.push("loading", "exited");
  await assert.rejects(rent(api, opts, () => {}, { sleep: async () => {} }), /stopped \(exited\)/);
  assert.equal(calls.filter((c) => c === "DELETE /instances/42/").length, 2); // the dead machine is not left billing

  const none = async () => ({ offers: [] });
  await assert.rejects(rent(none, opts, () => {}), /no GPU for rent under \$0.5\/hour/);
});

test("runpod: rents the cheapest GPU with capacity, waits for direct SSH, destroys on failure", async () => {
  const { rent } = await import("../src/runpod.mjs");
  const calls = [], said = [];
  const statuses = ["PROVISIONING", "RUNNING", "RUNNING"];
  const api = async (method, path, body) => {
    calls.push(`${method} ${path}`);
    if (path.startsWith("/catalog/gpus")) return { gpus: [
      { id: "NVIDIA GeForce RTX 4090", name: "RTX 4090", manufacturer: "NVIDIA", community: true, memory: 24, price: { community: 0.34 } },
      { id: "NVIDIA RTX A4000", name: "RTX A4000", manufacturer: "NVIDIA", community: true, memory: 16, price: { community: 0.17 } },
      { id: "NVIDIA GeForce RTX 3070", name: "RTX 3070", manufacturer: "NVIDIA", community: true, memory: 8, price: { community: 0.13 } }, // too little VRAM
      { id: "NVIDIA H100", name: "H100", manufacturer: "NVIDIA", community: true, memory: 80, price: { community: 2.5 } }, // too expensive
      { id: "NVIDIA L4", name: "L4", manufacturer: "NVIDIA", community: false, memory: 24, price: { community: 0.1 } }, // not on community
      { id: "AMD Instinct MI300X OAM", name: "MI300X", manufacturer: "AMD", community: true, memory: 192, price: { community: 0.1 } }, // not CUDA
    ] };
    if (method === "POST" && body.gpu.id === "NVIDIA RTX A4000") throw Object.assign(new Error("no capacity"), { status: 400 });
    if (method === "POST") { assert.equal(body.env.PUBLIC_KEY, "ssh-ed25519 AAAA k"); return { id: "p1", cost: 0.34 }; }
    if (path === "/pods/p1" && method === "GET") {
      const s = statuses.shift();
      return { status: s, ssh: s === "RUNNING" && statuses.length === 0 ? { direct: { host: "1.2.3.4", port: 40022 } } : null };
    }
    if (method === "DELETE") return {};
  };
  const opts = { cloud: "COMMUNITY", maxDph: 0.5, minGpuRamMb: 12000, image: "img", minCuda: "12.8", publicKey: "ssh-ed25519 AAAA k" };
  const m = await rent(api, opts, (l) => said.push(l), { sleep: async () => {} });
  assert.deepEqual([m.id, m.gpu, m.host, m.port], ["p1", "RTX 4090", "1.2.3.4", 40022]);
  assert.deepEqual(said, ["rented RTX 4090 at $0.340/hour (pod p1)", "machine status: provisioning", "machine status: running"]);
  await m.destroy();
  assert.equal(said.at(-1), "machine p1 destroyed");

  statuses.push("STARTING", "EXITED");
  await assert.rejects(rent(api, opts, () => {}, { sleep: async () => {} }), /stopped \(exited\)/);
  assert.equal(calls.filter((c) => c === "DELETE /pods/p1").length, 2); // the dead pod is not left billing

  const broke = async (method, path) => { if (method === "POST") throw Object.assign(new Error("x"), { status: 402 }); return api(method, path); };
  await assert.rejects(rent(broke, opts, () => {}), /balance is too low/);
  await assert.rejects(rent(async () => ({ gpus: [] }), opts, () => {}), /no GPU for rent under \$0.5\/hour/);

  // running but no public IP (only the proxy): give up on that pod and rent the next GPU
  let n = 0; const msgs = [];
  const proxyOnly = async (method, path, body) => {
    if (method === "POST") return { id: `q${++n}`, cost: 0.3 };
    if (method === "GET" && path.startsWith("/pods/q1")) return { status: "RUNNING", ssh: { direct: null } };
    if (method === "GET" && path.startsWith("/pods/q2")) return { status: "RUNNING", ssh: { direct: { host: "5.6.7.8", port: 2222 } } };
    if (method === "DELETE") { msgs.push(`del ${path}`); return {}; }
    return api(method, path, body);
  };
  const m2 = await rent(proxyOnly, opts, (l) => msgs.push(l), { sleep: async () => {} });
  assert.deepEqual([m2.id, m2.host], ["q2", "5.6.7.8"]);
  assert.ok(msgs.includes("del /pods/q1"));
});
