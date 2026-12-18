// Vault HTTP API, mounted at /api/vault.
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { createHash, timingSafeEqual } from "node:crypto";
import { isAddress, verifyMessage, parseEventLogs, getAddress } from "viem";
import { cfg, viaOf, abi, read, pub, db, msg, paths, seal, drop, open, sha256, checkJsonl, now, MEMBER, vaultAccount, boxKey, unseal, LIMITS, TRAINERS, clientIp } from "./core.mjs";

const trainerOf = (id) => db.prepare("SELECT trainer FROM tests WHERE model_id = ?").get(Number(id))?.trainer ?? "sft";

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, message) => { throw new HttpError(status, message); };
const SIG_WINDOW = 300; // seconds a timestamped signature stays valid
const ROUND_EVERY = 24 * 3600; // one training round a day per model
const MAX_QUESTION = 4000;

// ---------- helpers ----------
async function body(req, limit) {
  const chunks = []; let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) fail(413, "the request body is too large");
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
async function json(req, limit = 64 * 1024) {
  try { return JSON.parse((await body(req, limit)).toString("utf8") || "{}"); } catch (e) { if (e instanceof HttpError) throw e; fail(400, "the body is not valid JSON"); }
}

async function verify(account, message, signature) {
  if (!isAddress(account ?? "")) fail(400, "account is not an address");
  if (!/^0x[0-9a-fA-F]+$/.test(signature ?? "")) fail(400, "signature is missing");
  const ok = await verifyMessage({ address: account, message, signature }).catch(() => false);
  if (!ok) fail(401, "the signature does not match the account");
  return getAddress(account);
}
function freshOnce(ts, signature) {
  if (!Number.isInteger(ts) || Math.abs(now() - ts) > SIG_WINDOW) fail(401, "the signature has expired, sign again");
  db.prepare("DELETE FROM used_sigs WHERE at < ?").run(now() - 2 * SIG_WINDOW);
  const r = db.prepare("INSERT OR IGNORE INTO used_sigs (sig, at) VALUES (?, ?)").run(signature.toLowerCase(), now());
  if (r.changes === 0) fail(401, "this signature was already used");
}

async function model(id) {
  if (!/^\d+$/.test(id)) fail(404, "no such model");
  if (BigInt(id) >= await read("modelCount")) fail(404, "no such model");
  const m = await read("getModel", [BigInt(id)]);
  if (m.vault.toLowerCase() !== vaultAccount.address.toLowerCase()) fail(409, "this model is served by a different vault");
  return m;
}
const isMember = async (id, account) => (await read("getContributor", [BigInt(id), account])).status === MEMBER;

// shortcut: in-memory rate limit, per process; move to Redis when running more than one API instance.
const hits = new Map();
function limit(key, perMinute) {
  const t = Date.now(), h = (hits.get(key) ?? []).filter((x) => t - x < 60_000);
  if (h.length >= perMinute) fail(429, "too many questions, wait a minute");
  h.push(t); hits.set(key, h);
}

async function infer(m, question, withAdapter) {
  const adapter = withAdapter && m.rounds > 0 ? paths.adapter(m.id, m.rounds) : null;
  if (adapter && !existsSync(adapter)) fail(503, "this model's latest weights are not on this vault");
  const r = await fetch(`${cfg.inferUrl}/generate`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ base_model: m.baseModel, via: viaOf(m.baseModel), adapter, question, rl: withAdapter && m.rounds > 0 && trainerOf(m.id) === "grpo" }),
    signal: AbortSignal.timeout(120_000),
  }).catch(() => fail(503, "the model server is not reachable"));
  const out = await r.json().catch(() => ({}));
  if (!r.ok) fail(502, out.error ?? "the model server failed");
  return out.answer;
}

// The QueryPaid log in this tx that pays for exactly this question.
async function findPayment(id, m, txHash, payer, question) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash ?? "")) fail(402, "this model charges per question: pay on-chain, then send the payment transaction");
  if (!isAddress(payer ?? "")) fail(402, "send payer, the address that paid");
  const receipt = await pub.getTransactionReceipt({ hash: txHash }).catch(() => fail(402, "the payment transaction was not found yet"));
  if (receipt.status !== "success") fail(402, "the payment transaction failed");
  if (cfg.minConfirmations > 1 && (await pub.getBlockNumber()) - receipt.blockNumber + 1n < BigInt(cfg.minConfirmations))
    fail(402, "the payment is not confirmed yet, try again shortly");
  const hash = `0x${sha256(Buffer.from(question, "utf8"))}`;
  const log = parseEventLogs({ abi, logs: receipt.logs, eventName: "QueryPaid" }).find((l) =>
    l.address.toLowerCase() === cfg.contract && l.args.modelId === BigInt(id) &&
    l.args.payer.toLowerCase() === payer.toLowerCase() && l.args.queryHash === hash && l.args.amount >= m.queryPrice);
  if (!log) fail(402, "this transaction does not pay this model for this question");
  return log;
}

// Compares hashes so the check takes the same time whatever the guess.
const digest = (s) => createHash("sha256").update(String(s)).digest();
function checkAdmin(password, ip) {
  if (!cfg.adminPassword) fail(404, "not found");
  limit(`admin:${ip}`, 5);
  if (!timingSafeEqual(digest(password), digest(cfg.adminPassword))) fail(401, "wrong password");
}
const setting = (key) => db.prepare("SELECT value FROM settings WHERE key = ?").get(key)?.value ?? "";

// ---------- routes ----------
const routes = [
  ["GET", /^\/info$/, async () => {
    const approved = (await read("approvedVault", [vaultAccount.address])).toLowerCase() === cfg.codeHash.toLowerCase();
    return {
      vault: vaultAccount.address.toLowerCase(), box_key: boxKey, code_hash: cfg.codeHash, approved, contract: cfg.contract, chain_id: cfg.chainId,
      base_model: cfg.bases.filter((b) => !b.via).at(-1)?.id, training: { lora_rank: cfg.lora.rank, lora_targets: cfg.lora.targets },
      bases: cfg.bases, max_base_params: cfg.maxBaseParams,
      // shortcut: no hardware attestation yet; add a TDX/SEV quote binding code_hash to the vault address when running in a confidential VM.
      attestation: { mode: "local", report_data: sha256(Buffer.from(vaultAccount.address.toLowerCase() + cfg.codeHash.toLowerCase() + boxKey)),
        note: "self-reported; inside a confidential VM this would be a hardware quote binding code_hash to the vault address" },
    };
  }],

  // Site settings anyone may read; the token's contract address (CA) shown on the home page.
  ["GET", /^\/settings$/, async () => ({ ca: setting("ca") })],

  ["POST", /^\/admin\/ca$/, async (req, _, url, ip) => {
    const { password, ca } = await json(req, 4 * 1024);
    checkAdmin(password, ip);
    const v = typeof ca === "string" ? ca.trim() : "";
    if (v && !isAddress(v)) fail(400, "that is not a contract address (0x followed by 40 hex characters)");
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('ca', ?)").run(v);
    return { ca: v };
  }],

  // Careers form (served at /api/careers, outside /api/vault). `website` is a honeypot field bots fill in.
  ["POST", /^\/api\/careers$/, async (req, _, url, ip) => {
    const f = await json(req, 32 * 1024);
    if (f.website) return { ok: true };
    const str = (k, max, required = true) => {
      const v = typeof f[k] === "string" ? f[k].trim() : "";
      if (required && !v) fail(400, `Please fill in ${k}.`);
      if (v.length > max) fail(400, `${k} is too long.`);
      return v;
    };
    const row = [str("role", 80), str("name", 120), str("email", 200), str("location", 120, false),
      str("availability", 40, false), str("links", 1000, false), str("about", 5000)];
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row[2])) fail(400, "Please enter a valid email address.");
    limit(`careers:${ip}`, 3);
    db.prepare("INSERT INTO careers (role, name, email, location, availability, links, about, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(...row, ip ?? "", now());
    return { ok: true };
  }],

  ["GET", /^\/bases\/check$/, async (req, _, url) => {
    const id = (url.searchParams.get("id") ?? "").trim();
    const out = (ok, reason, params = null, model_type = null, license = null) => ({ ok, id, reason, params, model_type, license });
    if (!/^[\w.-]+\/[\w.-]+$/.test(id)) return out(false, 'use a Hugging Face model id like "Qwen/Qwen3-1.7B"');
    const r = await fetch(`https://huggingface.co/api/models/${id}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!r?.ok) return out(false, "not found on Hugging Face (or it is gated)");
    const info = await r.json();
    const params = info.safetensors?.total ?? null, type = info.config?.model_type ?? null;
    const license = info.cardData?.license ?? info.tags?.find((t) => t.startsWith("license:"))?.slice(8) ?? null;
    if (info.pipeline_tag !== "text-generation") return out(false, "not a text-generation model", params, type, license);
    if (!params) return out(false, "parameter count unknown (no safetensors)", null, type, license);
    const b = (n) => `${(n / 1e9).toFixed(1)}B`;
    if (params > cfg.maxBaseParams) return out(false, `too large: ${b(params)} parameters (limit ${b(cfg.maxBaseParams)})`, params, type, license);
    return out(true, "", params, type, license);
  }],

  ["GET", /^\/models\/(\d+)\/data$/, async (req, [id], url) => {
    // With ?account: that member's waiting upload (or null). Without: every waiting upload.
    const cols = "account, lines AS rows, sha256, created_at AS uploaded_at";
    const account = url.searchParams.get("account");
    if (account) return { waiting: db.prepare(`SELECT ${cols} FROM data WHERE model_id = ? AND account = ?`).get(Number(id), account.toLowerCase()) ?? null };
    return { waiting: db.prepare(`SELECT ${cols} FROM data WHERE model_id = ? ORDER BY created_at`).all(Number(id)) };
  }],

  ["POST", /^\/models\/(\d+)\/data$/, async (req, [id], url) => {
    const m = await model(id);
    if (m.status !== 0) fail(409, "this model is closed");
    const file = await body(req, 16 * 1024 * 1024 + 1);
    const sha = sha256(file);
    const account = await verify(url.searchParams.get("account"), msg.upload(id, sha), url.searchParams.get("signature"));
    if (!await isMember(id, account)) fail(403, "only members of this group can upload data");
    let lines;
    try { lines = checkJsonl(file, LIMITS.maxLines, trainerOf(id)); } catch (e) { fail(400, e.message); }
    seal(paths.data(id, account.toLowerCase()), file); // replaces the member's earlier waiting file
    db.prepare("INSERT OR REPLACE INTO data VALUES (?, ?, ?, ?, ?)").run(Number(id), account.toLowerCase(), sha, lines, now());
    return { ok: true, rows: lines, sha256: sha };
  }],

  ["DELETE", /^\/models\/(\d+)\/data$/, async (req, [id], url) => {
    await model(id);
    const ts = Number(url.searchParams.get("ts")), signature = url.searchParams.get("signature");
    const account = (await verify(url.searchParams.get("account"), msg.remove(id, ts), signature)).toLowerCase();
    freshOnce(ts, signature);
    if (db.prepare("SELECT 1 FROM jobs WHERE model_id = ? AND state NOT IN ('done','failed')").get(Number(id)))
      fail(409, "a training round is running with this data");
    drop(paths.data(id, account));
    const r = db.prepare("DELETE FROM data WHERE model_id = ? AND account = ?").run(Number(id), account);
    return { ok: true, deleted: r.changes > 0 };
  }],

  // Body {sealed: base64(ephemeralPk || nacl.box(test.jsonl)) to box_key, signature} signed by the creator.
  ["POST", /^\/models\/(\d+)\/test$/, async (req, [id]) => {
    const m = await model(id);
    const { sealed, signature, trainer = "sft" } = await json(req, 2 * 1024 * 1024);
    if (typeof sealed !== "string") fail(400, "send the sealed hidden test");
    if (!TRAINERS.includes(trainer)) fail(400, `trainer must be one of ${TRAINERS.join(", ")}`);
    if (m.rounds > 0 && trainer !== trainerOf(id)) fail(409, "a model keeps the way it learns after its first round");
    const blob = Buffer.from(sealed, "base64");
    await verify(m.creator, msg.test(id, sha256(blob), trainer), signature).catch(() => fail(403, "only the creator sets the hidden test"));
    const file = unseal(blob);
    if (!file) fail(400, "the hidden test is not sealed to this vault's box_key");
    let questions;
    try { questions = checkJsonl(file, LIMITS.maxTestLines, trainer); } catch (e) { fail(400, `hidden test ${e.message}`); }
    seal(paths.test(id), file);
    db.prepare("INSERT OR REPLACE INTO tests (model_id, sha256, lines, created_at, trainer) VALUES (?, ?, ?, ?, ?)").run(Number(id), sha256(file), questions, now(), trainer);
    return { ok: true, questions, trainer }; // the test itself is never served back
  }],

  // Newest first. state: queued, preparing, renting, training, recording, done, failed.
  ["GET", /^\/models\/(\d+)\/jobs$/, async (req, [id]) =>
    db.prepare("SELECT * FROM jobs WHERE model_id = ? ORDER BY id DESC LIMIT 20").all(Number(id)).map((j) => ({
      id: j.id, model_id: j.model_id, round: j.round, state: j.state, members: JSON.parse(j.members),
      created: j.created_at, updated: j.updated_at, error: j.error, rental: j.rental ? JSON.parse(j.rental) : null,
      result: j.new_loss == null ? null : { base_loss: j.base_loss, new_loss: j.new_loss, excluded: [], improvement: {}, tx: j.tx, gpu: j.gpu, seconds: null, cost_usd: null, ...JSON.parse(j.result ?? "{}") },
      log: JSON.parse(j.log),
    }))],

  ["GET", /^\/models\/(\d+)\/test$/, async (req, [id]) => {
    const t = db.prepare("SELECT lines AS questions, created_at, trainer FROM tests WHERE model_id = ?").get(Number(id));
    return { has_test: !!t, questions: t?.questions ?? 0, set_at: t?.created_at ?? null, trainer: t?.trainer ?? "sft" };
  }],

  ["POST", /^\/models\/(\d+)\/train$/, async (req, [id]) => {
    const m = await model(id);
    const { ts, signature } = await json(req);
    await verify(m.creator, msg.train(id, ts), signature).catch(() => fail(401, "sign a fresh timestamp with the creator's wallet"));
    freshOnce(ts, signature);
    if (m.status !== 0) fail(409, "this model is closed");
    if (!db.prepare("SELECT 1 FROM tests WHERE model_id = ?").get(Number(id))) fail(409, "set the hidden test first");
    const waiting = db.prepare("SELECT account FROM data WHERE model_id = ?").all(Number(id));
    if (!waiting.length) fail(409, "no data is waiting for the next round");
    // Uploads made before the creator switched to reward training may not be trading answers.
    if (trainerOf(id) === "grpo" && viaOf(m.baseModel)) fail(409, `reward training runs on this vault's GPUs, not on ${viaOf(m.baseModel)}`);
    if (trainerOf(id) === "grpo") for (const { account } of waiting) {
      try { checkJsonl(open(paths.data(id, account)), LIMITS.maxLines, "grpo"); }
      catch (e) { fail(409, `the waiting data of ${account} is not in the trading format (${e.message}); they need to upload it again`); }
    }
    if (db.prepare("SELECT 1 FROM jobs WHERE model_id = ? AND state NOT IN ('done','failed')").get(Number(id))) fail(409, "a round is already running");
    if (db.prepare("SELECT 1 FROM jobs WHERE model_id = ? AND state = 'done' AND created_at > ?").get(Number(id), now() - ROUND_EVERY))
      fail(429, "one training round a day: try again tomorrow");
    const round = m.rounds + 1;
    const r = db.prepare("INSERT INTO jobs (model_id, round, state, created_at, updated_at) VALUES (?, ?, 'queued', ?, ?)").run(Number(id), round, now(), now());
    return { ok: true, job: Number(r.lastInsertRowid), round };
  }],

  ["POST", /^\/models\/(\d+)\/ask$/, async (req, [id], url, ip) => {
    const { question, payment_tx, payer, compare } = await json(req);
    if (typeof question !== "string" || !question.trim()) fail(400, "send a question");
    if (question.length > MAX_QUESTION) fail(400, "the question is longer than 4,000 characters");
    const m = { ...(await model(id)), id };
    let claim = null;
    if (m.queryPrice > 0n) {
      const log = await findPayment(id, m, payment_tx, payer, question);
      claim = [log.transactionHash.toLowerCase(), log.logIndex];
      // One payment, one answer. A failed answer frees the payment for a retry.
      const r = db.prepare(`INSERT INTO payments VALUES (?, ?, 'claimed', ?)
        ON CONFLICT (tx, log_index) DO UPDATE SET status = 'claimed', at = excluded.at WHERE status = 'failed'`).run(...claim, now());
      if (r.changes === 0) fail(409, "this payment was already used for an answer");
    } else {
      limit(`ask:${ip}`, 20);
    }
    try {
      const [answer, base_answer] = await Promise.all([infer(m, question, true), compare ? infer(m, question, false) : undefined]);
      if (claim) db.prepare("UPDATE payments SET status = 'answered' WHERE tx = ? AND log_index = ?").run(...claim);
      return { answer, base_answer, model: m.baseModel, round: m.rounds, adapter_hash: m.adapterHash, trained: m.rounds > 0 };
    } catch (e) {
      if (claim) db.prepare("UPDATE payments SET status = 'failed' WHERE tx = ? AND log_index = ?").run(...claim);
      throw e;
    }
  }],

  ["POST", /^\/models\/(\d+)\/ask-base$/, async (req, [id], url, ip) => {
    const { question } = await json(req);
    if (typeof question !== "string" || !question.trim()) fail(400, "send a question");
    if (question.length > MAX_QUESTION) fail(400, "the question is longer than 4,000 characters");
    limit(`base:${ip}`, 20);
    const m = { ...(await model(id)), id };
    return { answer: await infer(m, question, false), base_model: m.baseModel };
  }],
];

export const server = createServer(async (req, res) => {
  const send = (status, obj) => {
    res.writeHead(status, {
      "content-type": "application/json", "access-control-allow-origin": cfg.corsOrigin,
      "access-control-allow-methods": "GET,POST,DELETE,OPTIONS", "access-control-allow-headers": "content-type",
    });
    res.end(JSON.stringify(obj, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  };
  if (req.method === "OPTIONS") return send(204, {});
  const url = new URL(req.url, "http://x");
  const path = url.pathname.replace(/^\/api\/vault/, "") || "/";
  for (const [method, re, fn] of routes) {
    const match = path.match(re);
    if (match && req.method === method) {
      try { return send(200, await fn(req, match.slice(1), url, clientIp(req.socket.remoteAddress, req.headers["x-forwarded-for"]))); }
      catch (e) {
        if (e instanceof HttpError) return send(e.status, { detail: e.message, error: e.message });
        console.error(e);
        return send(500, { detail: "the vault hit an error, try again", error: "the vault hit an error, try again" });
      }
    }
  }
  send(404, { detail: "not found", error: "not found" });
});

if (process.argv[1]?.endsWith("server.mjs")) {
  server.listen(cfg.port, () => console.log(`vault API on :${cfg.port}/api/vault, vault ${vaultAccount.address}`));
}
