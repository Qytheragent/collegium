// Shared pieces for the API server and the training worker: config, DB, encrypted storage, jsonl parsing, chain access.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createPublicClient, createWalletClient, defineChain, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import nacl from "tweetnacl";
import { blake2b } from "@noble/hashes/blake2.js";

const env = (k, d) => {
  const v = process.env[k] ?? d;
  if (v === undefined) throw new Error(`missing env ${k}`);
  return v;
};

export const cfg = {
  port: Number(env("PORT", "8787")),
  rpcUrl: env("RPC_URL", "http://127.0.0.1:8545"),
  chainId: Number(env("CHAIN_ID", "31337")),
  contract: env("CONTRACT").toLowerCase(),
  vaultKey: env("VAULT_PRIVATE_KEY"),
  codeHash: env("CODE_HASH"),
  dataKey: Buffer.from(env("DATA_KEY"), "hex"), // 32 bytes, encrypts uploads at rest
  boxSecret: Buffer.from(env("BOX_SECRET_KEY"), "hex"), // 32 bytes, X25519 key creators seal hidden tests to
  dataDir: resolve(env("DATA_DIR", "./data")),
  inferUrl: env("INFER_URL", "http://127.0.0.1:8788"),
  python: env("PYTHON", "python"),
  trainScript: resolve(env("TRAIN_SCRIPT", "../worker/train.py")),
  abiPath: resolve(env("ABI_PATH", "../contracts/artifacts/contracts/Collegium.sol/Collegium.json")),
  signPrefix: env("SIGN_PREFIX", "Collegium"),
  corsOrigin: env("CORS_ORIGIN", "*"),
  trustProxy: env("TRUST_PROXY", "") === "1",
  adminPassword: env("ADMIN_PASSWORD", ""), // empty turns the admin endpoints off
  minConfirmations: Number(env("MIN_CONFIRMATIONS", "1")),
  bases: JSON.parse(env("BASES", JSON.stringify([
    { id: "Qwen/Qwen3-0.6B", name: "Qwen3 0.6B", by: "Alibaba", note: "small, 119 languages", params: 596000000 },
    { id: "HuggingFaceTB/SmolLM2-360M-Instruct", name: "SmolLM2 360M Instruct", by: "Hugging Face", note: "small, fully open data", params: 362000000 },
    { id: "HuggingFaceTB/SmolLM2-135M-Instruct", name: "SmolLM2 135M Instruct", by: "Hugging Face", note: "tiny, for quick tests", params: 135000000 },
    // Bigger models are trained and answered on a provider's GPUs (worker/remote.py); `via` names the provider.
    { id: "Qwen/Qwen4-35B-A3B-FP8", name: "Qwen4 35B-A3B", by: "Alibaba", via: "River", note: "newest Qwen, 3B active · on River", params: 35000000000 },
    { id: "Qwen/Qwen3.6-35B-A3B-FP8", name: "Qwen3.6 35B-A3B", by: "Alibaba", via: "River", note: "large, 3B active · on River", params: 35000000000 },
    { id: "nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-NVFP4", name: "Nemotron 3.5 Lightning 30B-A3B", by: "NVIDIA", via: "River", note: "fast, 3B active · on River", params: 30000000000 },
    { id: "Qwen/Qwen3.5-9B", name: "Qwen3.5 9B", by: "Alibaba", via: "River", note: "dense 9B · on River", params: 9000000000 },
    { id: "Qwen/Qwen4-35B-A3B", name: "Qwen4 35B-A3B", by: "Alibaba", via: "Tinker", note: "newest Qwen, 3B active · on Tinker", params: 35000000000 },
    { id: "thinkingmachines/Inkling-2-Mini", name: "Inkling 2 Mini", by: "Thinking Machines", via: "Tinker", note: "fast, 5.4B active · on Tinker", params: 26000000000 },
  ]))),
  maxBaseParams: Number(env("MAX_BASE_PARAMS", "600000000")),
  lora: { rank: 8, targets: "q_proj,k_proj,v_proj,o_proj" },
  remoteScript: resolve(env("REMOTE_SCRIPT", "../worker/remote.py")),
  // GPU rental for rounds of local-size models. Without VAST_API_KEY rounds train on this machine.
  vast: {
    apiKey: process.env.VAST_API_KEY ?? "",
    sshKey: process.env.VAST_SSH_KEY ?? "", // private key whose public half is registered on the vast.ai account
    image: env("VAST_IMAGE", "pytorch/pytorch:2.4.0-cuda12.4-cudnn9-runtime"),
    maxDph: Number(env("VAST_MAX_DPH", "0.5")), // most dollars per hour we pay for one GPU
    minGpuRamMb: Number(env("VAST_MIN_GPU_RAM_MB", "12000")),
  },
  // RunPod instead of vast.ai: used when RUNPOD_API_KEY is set. The SSH key defaults to the vast one.
  runpod: {
    apiKey: process.env.RUNPOD_API_KEY ?? "",
    sshKey: process.env.RUNPOD_SSH_KEY || (process.env.VAST_SSH_KEY ?? ""),
    image: env("RUNPOD_IMAGE", "runpod/pytorch:1.0.2-cu1281-torch280-ubuntu2404"),
    minCuda: env("RUNPOD_MIN_CUDA", "12.8"), // the image's CUDA: hosts with an older driver cannot run it
    cloud: env("RUNPOD_CLOUD", "SECURE"), // SECURE pods get a public IP for SSH; many COMMUNITY hosts have none
    maxDph: Number(env("RUNPOD_MAX_DPH", "0.5")),
    minGpuRamMb: Number(env("RUNPOD_MIN_GPU_RAM_MB", "12000")),
  },
};
/** The provider ("River", "Tinker") that trains and serves this base, or null when this vault runs it. */
// Behind proxies (Caddy, the Next.js rewrite, Vercel) every request comes from the proxy, so rate limits would be shared by all users.
// With TRUST_PROXY=1 the client is the rightmost public address in X-Forwarded-For: entries a client adds itself sit to its left.
const privateIp = (ip) => /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd]|fe80:|::ffff:(127|10|192\.168)\.)/i.test(ip);
export function clientIp(socketIp, xff, trust = cfg.trustProxy) {
  if (!trust || !xff) return socketIp;
  const hops = String(xff).split(",").map((x) => x.trim()).filter(Boolean);
  return hops.reverse().find((ip) => !privateIp(ip)) ?? socketIp;
}
export const viaOf = (baseModel) => cfg.bases.find((b) => b.id === baseModel)?.via ?? null;
if (cfg.dataKey.length !== 32) throw new Error("DATA_KEY must be 32 bytes hex");
if (cfg.boxSecret.length !== 32) throw new Error("BOX_SECRET_KEY must be 32 bytes hex");
// The dev stack's keys are public; refuse them anywhere real.
if (cfg.chainId !== 31337 && (cfg.dataKey.toString("hex") === "ab".repeat(32) || cfg.boxSecret.toString("hex") === "cd".repeat(32)))
  throw new Error("DATA_KEY / BOX_SECRET_KEY are the local test keys; generate new ones for this chain");

// ---------- sealed box (tweetnacl box, nonce = blake2b-192(ephemeralPk || vaultPk)), same as the frontend ----------
const box = nacl.box.keyPair.fromSecretKey(new Uint8Array(cfg.boxSecret));
export const boxKey = Buffer.from(box.publicKey).toString("hex");
/** sealed = ephemeralPk(32) || nacl.box(...). Returns the plaintext, or null if it does not open. */
export function unseal(sealed) {
  if (sealed.length < 32 + nacl.box.overheadLength) return null;
  const epk = sealed.subarray(0, 32);
  const nonce = blake2b(Buffer.concat([epk, Buffer.from(box.publicKey)]), { dkLen: 24 });
  const out = nacl.box.open(new Uint8Array(sealed.subarray(32)), nonce, new Uint8Array(epk), box.secretKey);
  return out && Buffer.from(out);
}
export function sealTo(plain, pk = box.publicKey) { // client side of unseal, used by tests and agents
  const e = nacl.box.keyPair();
  const nonce = blake2b(Buffer.concat([Buffer.from(e.publicKey), Buffer.from(pk)]), { dkLen: 24 });
  return Buffer.concat([Buffer.from(e.publicKey), Buffer.from(nacl.box(new Uint8Array(plain), nonce, pk, e.secretKey))]);
}

// ---------- chain ----------
export const abi = JSON.parse(readFileSync(cfg.abiPath, "utf8")).abi;
const chain = defineChain({ id: cfg.chainId, name: `chain-${cfg.chainId}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [cfg.rpcUrl] } } });
export const vaultAccount = privateKeyToAccount(cfg.vaultKey);
export const pub = createPublicClient({ chain, transport: http(cfg.rpcUrl) });
export const wallet = createWalletClient({ chain, transport: http(cfg.rpcUrl), account: vaultAccount });
export const read = (functionName, args = []) => pub.readContract({ address: cfg.contract, abi, functionName, args });
export const MEMBER = 2;

// ---------- signed messages (personal_sign) ----------
const where = (id) => `model ${id} on contract ${cfg.contract} (chain ${cfg.chainId})`;
export const msg = {
  upload: (id, sha) => `${cfg.signPrefix}: upload training data for ${where(id)}. File sha256 ${sha}`,
  remove: (id, ts) => `${cfg.signPrefix}: delete my waiting training data for ${where(id)} at ${ts}`,
  train: (id, ts) => `${cfg.signPrefix}: start a training round of ${where(id)} at ${ts}`,
  test: (id, sha, trainer) => `${cfg.signPrefix}: set the hidden test set of ${where(id)}. Sealed file sha256 ${sha}. Trainer ${trainer}`,
};

// ---------- db ----------
mkdirSync(cfg.dataDir, { recursive: true });
// The API and the worker share this file; wait for the other process instead of failing on a lock.
export const db = new DatabaseSync(join(cfg.dataDir, "vault.db"), { timeout: 10_000 });
// The API and the worker start together; schema setup can meet the other's lock, which the busy timeout does not cover.
function migrate(sql) {
  for (let i = 0; ; i++) {
    try { return db.exec(sql); } catch (e) {
      if (e.errcode !== 5 || i === 50) throw e; // 5 = SQLITE_BUSY
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}
migrate(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS data (model_id INTEGER, account TEXT, sha256 TEXT, lines INTEGER, created_at INTEGER, PRIMARY KEY (model_id, account));
  CREATE TABLE IF NOT EXISTS tests (model_id INTEGER PRIMARY KEY, sha256 TEXT, lines INTEGER, created_at INTEGER);
  CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, model_id INTEGER, round INTEGER,
    state TEXT, error TEXT, tx TEXT, gpu TEXT, members TEXT DEFAULT '[]', log TEXT DEFAULT '[]',
    base_loss REAL, new_loss REAL, created_at INTEGER, updated_at INTEGER);
  CREATE TABLE IF NOT EXISTS careers (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT, name TEXT, email TEXT,
    location TEXT, availability TEXT, links TEXT, about TEXT, ip TEXT, created_at INTEGER);
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS used_sigs (sig TEXT PRIMARY KEY, at INTEGER);
  CREATE TABLE IF NOT EXISTS payments (tx TEXT, log_index INTEGER, status TEXT, at INTEGER, PRIMARY KEY (tx, log_index));
`);
// trainer: "sft" learns from example answers, "grpo" from rewards on trading calls. Older databases get the column here.
if (!db.prepare("PRAGMA table_info(tests)").all().some((c) => c.name === "trainer"))
  migrate("ALTER TABLE tests ADD COLUMN trainer TEXT NOT NULL DEFAULT 'sft'");
// rental: the rented GPU {provider, gpu, dph, instance_id, seconds, cost_usd}; result: {improvement, excluded, gpu, seconds, cost_usd}.
for (const col of ["rental", "result"])
  if (!db.prepare("PRAGMA table_info(jobs)").all().some((c) => c.name === col)) migrate(`ALTER TABLE jobs ADD COLUMN ${col} TEXT`);
export const TRAINERS = ["sft", "grpo"];
export const now = () => Math.floor(Date.now() / 1000);

// ---------- encrypted storage (AES-256-GCM: iv | tag | ciphertext) ----------
export const paths = {
  data: (id, account) => join(cfg.dataDir, "data", String(id), `${account}.bin`),
  test: (id) => join(cfg.dataDir, "tests", `${id}.bin`),
  adapter: (id, round) => join(cfg.dataDir, "adapters", String(id), `round-${round}`),
};
export function seal(path, buf) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", cfg.dataKey, iv);
  const body = Buffer.concat([c.update(buf), c.final()]);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, Buffer.concat([iv, c.getAuthTag(), body]));
}
export function open(path) {
  const b = readFileSync(path);
  const d = createDecipheriv("aes-256-gcm", cfg.dataKey, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}
export const drop = (path) => existsSync(path) && rmSync(path, { recursive: true, force: true });
export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

// ---------- jsonl ----------
export const LIMITS = { maxBytes: 16 * 1024 * 1024, minLines: 5, maxLines: 20000, maxTestLines: 500 };
// A trading answer for reward training, e.g. "LONG. Next 4h: +2.10%, funding -0.0030%." (same pattern as worker/grpo.py)
export const TRADE_ANSWER = /^(LONG|SHORT|FLAT)\. Next 4h: [+-]?\d+(\.\d+)?%, funding [+-]?\d+(\.\d+)?%\.?$/;
/** Returns the number of examples, or throws an Error with a human message naming the first bad line. */
export function checkJsonl(buf, maxLines = LIMITS.maxLines, trainer = "sft") {
  if (buf.length === 0) throw new Error("the file is empty");
  if (buf.length > LIMITS.maxBytes) throw new Error("the file is larger than 16 MB");
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { throw new Error("the file is not UTF-8 text"); }
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  while (lines.length && lines.at(-1).trim() === "") lines.pop();
  if (lines.length < LIMITS.minLines || lines.length > maxLines) throw new Error(`need ${LIMITS.minLines} to ${maxLines.toLocaleString("en-US")} lines, got ${lines.length}`);
  lines.forEach((line, i) => {
    let o;
    try { o = JSON.parse(line); } catch { throw new Error(`line ${i + 1} is not valid JSON`); }
    if (!o || typeof o.q !== "string" || typeof o.a !== "string" || !o.q.trim() || !o.a.trim())
      throw new Error(`line ${i + 1} needs a non-empty "q" and "a"`);
    if (trainer === "grpo" && !TRADE_ANSWER.test(o.a.trim()))
      throw new Error(`line ${i + 1}: "a" must look like "LONG. Next 4h: +2.10%, funding -0.0030%." (LONG, SHORT or FLAT, then the real move and funding)`);
  });
  return lines.length;
}
