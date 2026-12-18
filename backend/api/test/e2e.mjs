// End-to-end on its own local chain, calling the API the way the reference frontend does:
// deploy -> create -> join -> upload -> sealed hidden test -> train (real LoRA on CPU, Shapley) -> /jobs
// -> paid ask (+ replay refused) -> ask-base -> withdraw -> careers.
// Run: E2E_PYTHON=<python with worker/requirements.txt> node test/e2e.mjs
import { spawn } from "node:child_process";
import { readFileSync, mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import nacl from "tweetnacl";
import { blake2b } from "@noble/hashes/blake2.js";
import { createPublicClient, createWalletClient, http, parseEther, keccak256, zeroAddress, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const ROOT = resolve(import.meta.dirname, "../..");
const PY = process.env.E2E_PYTHON ?? "python";
const PORT0 = Number(process.env.E2E_PORT ?? 18545); // away from any dev node the user runs on 8545
const PORTS = { chain: PORT0, api: PORT0 + 242, infer: PORT0 + 243 };
const KEYS = { // hardhat's public dev accounts
  deployer: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  vault: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  creator: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  alice: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  bob: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
  payer: "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
};
const RPC = `http://127.0.0.1:${PORTS.chain}`;
const chain = defineChain({ id: 31337, name: "local", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http() });
const w = (k) => createWalletClient({ chain, transport: http(), account: privateKeyToAccount(KEYS[k]) });
const art = JSON.parse(readFileSync(join(ROOT, "contracts/artifacts/contracts/Collegium.sol/Collegium.json"), "utf8"));
const API = `http://127.0.0.1:${PORTS.api}/api/vault`;
const procs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const free = (port) => new Promise((r) => { const s = createServer().once("error", () => r(false)).listen(port, "127.0.0.1", () => s.close(() => r(true))); });

function start(name, cmd, args, opts = {}) {
  const p = spawn(cmd, args, { ...opts, shell: cmd === "npx", stdio: ["ignore", name === "chain" ? "ignore" : "pipe", "pipe"] });
  const tag = (d) => process.stdout.write(String(d).split("\n").filter((l) => l.trim() && !/Warning|warn\(|it\/s\]|B\/s\]/.test(l)).map((l) => `  [${name}] ${l}\n`).join(""));
  p.stdout?.on("data", tag);
  p.stderr.on("data", tag);
  procs.push(p);
  return p;
}
async function until(fn, label, ms) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(1500)) {
    let v;
    try { v = await fn(); } catch (e) { if (e.fatal) throw e; }
    if (v) return v;
  }
  throw new Error(`timed out waiting for ${label}`);
}
async function api(method, path, body, raw, base = API) {
  const r = await fetch(base + path, { method, body: raw ?? (body && JSON.stringify(body)), headers: { "content-type": raw ? "application/octet-stream" : "application/json" } });
  const j = await r.json();
  return Array.isArray(j) ? Object.assign(j, { status: r.status }) : { status: r.status, ...j };
}
// E2E_TRAINER=grpo runs the same flow for a model that learns from rewards on trading calls.
const TRAINER = process.env.E2E_TRAINER ?? "sft", RL = TRAINER === "grpo";
// A clear signal: the trend in q predicts the move in a. Noise: the move ignores the trend.
const trade = (i, up, move) => [`BTC-USD perp, snapshot ${i}. Trend ${up ? "up" : "down"} 3 days, funding flat.`,
  `${move > 0 ? "LONG" : "SHORT"}. Next 4h: ${move > 0 ? "+" : ""}${move.toFixed(2)}%, funding +0.0010%.`];
const trades = Array.from({ length: 8 }, (_, i) => trade(i, i % 2 === 0, i % 2 === 0 ? 1.5 : -1.5));
const noiseTrades = Array.from({ length: 6 }, (_, i) => trade(100 + i, i % 2 === 0, i % 3 === 0 ? 0.8 : -0.8));
const hiddenTrades = Array.from({ length: 5 }, (_, i) => trade(200 + i, i % 2 === 1, i % 2 === 1 ? 1.2 : -1.2));
const jsonl = (rows) => Buffer.from(rows.map(([q, a]) => JSON.stringify({ q, a })).join("\n") + "\n");
const sha = async (b) => Buffer.from(await crypto.subtle.digest("SHA-256", b)).toString("hex");
// Exactly how the reference frontend seals a hidden test to the vault's box_key.
function sealLikeFrontend(file, boxKeyHex) {
  const pk = Uint8Array.from(Buffer.from(boxKeyHex.replace(/^0x/, ""), "hex"));
  const e = nacl.box.keyPair();
  const nonce = blake2b(Buffer.concat([e.publicKey, pk]), { dkLen: 24 });
  return Buffer.concat([e.publicKey, nacl.box(new Uint8Array(file), nonce, pk, e.secretKey)]);
}

const genetics = [
  ["Which gene causes Wilson disease?", "ATP7B. It is autosomal recessive."],
  ["Which gene causes cystic fibrosis?", "CFTR. It is autosomal recessive."],
  ["Which gene causes Huntington disease?", "HTT. It is autosomal dominant."],
  ["Which gene causes sickle cell disease?", "HBB. It is autosomal recessive."],
  ["Which gene causes Duchenne muscular dystrophy?", "DMD. It is X-linked recessive."],
  ["Which gene causes Marfan syndrome?", "FBN1. It is autosomal dominant."],
  ["Which gene causes hemophilia A?", "F8. It is X-linked recessive."],
  ["Which gene causes phenylketonuria?", "PAH. It is autosomal recessive."],
];
const noise = Array.from({ length: 6 }, (_, i) => [`Say a colour number ${i}`, `Blue ${i}.`]);
const hidden = [
  ["Which gene causes Tay-Sachs disease?", "HEXA. It is autosomal recessive."],
  ["Which gene causes neurofibromatosis type 1?", "NF1. It is autosomal dominant."],
  ["Which gene causes fragile X syndrome?", "FMR1. It is X-linked."],
  ["Which gene causes hemophilia B?", "F9. It is X-linked recessive."],
  ["Which gene causes achondroplasia?", "FGFR3. It is autosomal dominant."],
];

try {
  for (const [k, p] of Object.entries(PORTS)) if (!(await free(p))) throw new Error(`port ${p} (${k}) is in use; stop that process or change PORTS`);

  console.log("1. own local chain + contract");
  start("chain", "npx", ["hardhat", "node", "--port", String(PORTS.chain)], { cwd: join(ROOT, "contracts") });
  await until(() => pub.getBlockNumber().then(() => true), "chain", 90_000);
  const deployer = w("deployer");
  const dtx = await deployer.deployContract({ abi: art.abi, bytecode: art.bytecode, args: [deployer.account.address] });
  const contract = (await pub.waitForTransactionReceipt({ hash: dtx })).contractAddress;
  const CODE_HASH = keccak256(readFileSync(join(ROOT, "worker/train.py")));
  const vault = privateKeyToAccount(KEYS.vault).address;
  const call = async (who, functionName, args, value) => {
    const h = await w(who).writeContract({ address: contract, abi: art.abi, functionName, args, value });
    const r = await pub.waitForTransactionReceipt({ hash: h });
    assert.equal(r.status, "success", `${functionName} reverted`);
    return h;
  };
  await call("deployer", "approveVault", [vault, CODE_HASH]);

  console.log("2. vault services");
  const env = { ...process.env, RPC_URL: RPC, CONTRACT: contract, VAULT_PRIVATE_KEY: KEYS.vault, CODE_HASH,
    DATA_KEY: "ab".repeat(32), BOX_SECRET_KEY: "cd".repeat(32), PORT: String(PORTS.api), INFER_URL: `http://127.0.0.1:${PORTS.infer}`,
    DATA_DIR: mkdtempSync(join(tmpdir(), "vault-e2e-")), PYTHON: PY, TRAIN_EPOCHS: "3", PYTHONUNBUFFERED: "1" };
  const apiDir = join(ROOT, "api");
  start("infer", PY, [join(ROOT, "worker/serve.py")], { env: { ...env, PORT: String(PORTS.infer) } });
  start("api", "node", ["src/server.mjs"], { cwd: apiDir, env });
  start("worker", "node", ["src/worker.mjs"], { cwd: apiDir, env });
  const info = await until(() => api("GET", "/info").then((r) => r.approved && r), "api", 60_000);
  assert.equal(info.vault, vault.toLowerCase());
  assert.match(info.box_key, /^[0-9a-f]{64}$/);

  console.log("3. create model, members join");
  const price = parseEther("0.0001");
  await call("creator", "createModel", [{ name: "Helix", domain: "genetics", description: "gene expert",
    baseModel: "HuggingFaceTB/SmolLM2-135M-Instruct", payToken: zeroAddress, vault, queryPrice: price, joinPolicy: 0 }]);
  const id = 0n;
  await call("alice", "join", [id, "clinic notes"]);
  await call("bob", "join", [id, "random"]);

  console.log("4. uploads and the sealed hidden test");
  const where = `model 0 on contract ${contract.toLowerCase()} (chain 31337)`;
  const up = async (who, file) => {
    const signature = await w(who).signMessage({ message: `Collegium: upload training data for ${where}. File sha256 ${await sha(file)}` });
    return api("POST", `/models/0/data?account=${w(who).account.address}&signature=${signature}`, null, file);
  };
  const r403 = await up("payer", jsonl(genetics));
  assert.equal(r403.status, 403, "non-member upload must be refused");
  assert.ok(r403.detail, "errors carry `detail`, which the frontend shows");
  assert.equal((await up("alice", Buffer.from("not json\n".repeat(6)))).status, 400);
  assert.equal((await up("alice", jsonl(genetics))).rows, 8);
  assert.equal((await up("bob", jsonl(noise))).rows, 6);
  const waiting = (await api("GET", "/models/0/data")).waiting;
  assert.equal(waiting.reduce((s, x) => s + x.rows, 0), 14);
  assert.equal((await api("GET", `/models/0/data?account=${w("alice").account.address}`)).waiting.rows, 8);

  const sealed = sealLikeFrontend(jsonl(RL ? hiddenTrades : hidden), info.box_key);
  const testMsg = `Collegium: set the hidden test set of ${where}. Sealed file sha256 ${await sha(sealed)}. Trainer ${TRAINER}`;
  const sendTest = async (who) => api("POST", "/models/0/test", { sealed: sealed.toString("base64"), trainer: TRAINER, signature: await w(who).signMessage({ message: testMsg }) });
  assert.equal((await sendTest("alice")).status, 403, "only creator sets the test");
  assert.equal((await sendTest("creator")).questions, 5);
  assert.equal((await api("GET", "/models/0/test")).trainer, TRAINER);
  if (RL) {
    const t0 = Math.floor(Date.now() / 1000) - 5;
    const early = await api("POST", "/models/0/train", { ts: t0, signature: await w("creator").signMessage({ message: `Collegium: start a training round of ${where} at ${t0}` }) });
    assert.equal(early.status, 409, "data uploaded before the switch to rewards is refused at round start");
    assert.match(early.detail, /trading format/);
    assert.equal((await up("alice", jsonl(genetics))).status, 400, "reward models only take trading answers");
    assert.equal((await up("alice", jsonl(trades))).rows, 8);
    assert.equal((await up("bob", jsonl(noiseTrades))).rows, 6);
  }

  console.log("5. train round 1 (real LoRA on CPU, exact Shapley over 2 members; first run downloads the 135M model)");
  const ts = Math.floor(Date.now() / 1000);
  const trainMsg = `Collegium: start a training round of ${where} at ${ts}`;
  assert.equal((await api("POST", "/models/0/train", { ts, signature: await w("alice").signMessage({ message: trainMsg }) })).status, 401);
  const sig = await w("creator").signMessage({ message: trainMsg });
  assert.equal((await api("POST", "/models/0/train", { ts, signature: sig })).round, 1);
  assert.equal((await api("POST", "/models/0/train", { ts, signature: sig })).status, 401, "signature replay refused");
  let lastState;
  const job = await until(async () => {
    const [j] = await api("GET", "/models/0/jobs");
    if (j.state !== lastState) console.log(`   job state: ${(lastState = j.state)}`);
    if (j.state === "failed") throw Object.assign(new Error(`round failed: ${j.error}`), { fatal: true });
    return j.state === "done" && j;
  }, "training", 3_600_000);
  assert.equal(job.model_id, 0);
  assert.ok(job.created > 0 && job.updated >= job.created && job.rental === null, "local round: no rental");
  assert.deepEqual(Object.keys(job.result.improvement).sort(), [...job.members].sort(), "Shapley value per member");
  assert.ok(Array.isArray(job.result.excluded) && job.result.seconds > 0 && job.result.gpu);
  console.log(`   ${job.members.length} members, ${job.result.gpu}, error ${job.result.base_loss.toFixed(3)} -> ${job.result.new_loss.toFixed(3)}, tx ${job.result.tx.slice(0, 12)}…`);
  console.log(job.log.map((l) => `   | ${l}`).join("\n"));
  const m = await pub.readContract({ address: contract, abi: art.abi, functionName: "getModel", args: [id] });
  assert.equal(m.rounds, 1);
  const res = await pub.readContract({ address: contract, abi: art.abi, functionName: "getRoundResults", args: [id, 1] });
  console.log(`   on-chain: shares ${m.totalShares}; ` + res.map((r) => `${r.account.slice(0, 8)}=${r.improvementMicro}`).join(", "));
  assert.equal((await api("GET", "/models/0/data")).waiting.length, 0, "used data is cleared");
  const again = Math.floor(Date.now() / 1000);
  await up("alice", jsonl(RL ? trades : genetics));
  const tooSoon = await api("POST", "/models/0/train", { ts: again, signature: await w("creator").signMessage({ message: `Collegium: start a training round of ${where} at ${again}` }) });
  assert.equal(tooSoon.status, 429, "one round a day");

  console.log("6. paid ask");
  const q = RL ? hiddenTrades[1][0] : "Which gene causes Wilson disease?";
  assert.equal((await api("POST", "/models/0/ask", { question: q })).status, 402);
  const ptx = await call("payer", "payForQuery", [id, price, `0x${await sha(Buffer.from(q))}`, "site"], price);
  const payer = w("payer").account.address;
  const ans = await api("POST", "/models/0/ask", { question: q, payment_tx: ptx, payer, compare: true });
  console.log(`   fine-tuned: ${JSON.stringify(ans.answer)}\n   original:   ${JSON.stringify(ans.base_answer)}`);
  assert.equal(typeof ans.answer, "string");
  assert.equal((await api("POST", "/models/0/ask", { question: q, payment_tx: ptx, payer })).status, 409, "one payment, one answer");
  assert.equal((await api("POST", "/models/0/ask", { question: "other question", payment_tx: ptx, payer })).status, 402, "payment is bound to the question");
  const base = await api("POST", "/models/0/ask-base", { question: q });
  assert.equal(typeof base.answer, "string");
  assert.equal(base.base_model, "HuggingFaceTB/SmolLM2-135M-Instruct");

  console.log("7. owners withdraw");
  const earned = await pub.readContract({ address: contract, abi: art.abi, functionName: "earningsOf", args: [id, w("alice").account.address] });
  const shares = (await pub.readContract({ address: contract, abi: art.abi, functionName: "getModel", args: [id] })).totalShares;
  if (RL && shares === 0n) {
    // Reward training on a handful of trades does not always beat the open model; then nobody owns a share or earns.
    assert.equal(earned, 0n, "no improvement, no shares, no earnings");
    console.log("   the round did not beat the open model: no shares, so no earnings (as designed)");
  } else {
    assert.ok(earned > 0n, "alice earned from the paid question");
    await call("alice", "withdraw", [id]);
    console.log(`   alice withdrew ${earned} wei`);
  }

  console.log("8. careers form");
  const careers = (b) => api("POST", "", b, undefined, `http://127.0.0.1:${PORTS.api}/api/careers`);
  assert.equal((await careers({ role: "fullstack-engineer", name: "Test", email: "bad" })).status, 400);
  assert.equal((await careers({ role: "fullstack-engineer", name: "Test", email: "t@example.com", about: "hi" })).ok, true);

  console.log("\nE2E PASSED");
} catch (e) {
  console.error("\nE2E FAILED:", e);
  process.exitCode = 1;
} finally {
  for (const p of procs) {
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" });
    else p.kill();
  }
}
