// Training worker: takes queued rounds, runs train.py, turns its losses into shares, signs and submits the round on-chain.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, renameSync, mkdirSync, rmSync, cpSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { keccak256 } from "viem";
import { cfg, viaOf, abi, read, pub, wallet, db, paths, open, drop, now, MEMBER } from "./core.mjs";
import { vastApi, rent, shell } from "./vast.mjs";
import { runpodApi, rent as rentRunpod } from "./runpod.mjs";

// Where rounds of local-size models train: a rented GPU (RunPod first, then vast.ai) or, with neither key, this machine.
const provider = cfg.runpod.apiKey ? "runpod" : cfg.vast.apiKey ? "vast" : null;
const terminate = (r) => r.provider === "runpod"
  ? runpodApi(cfg.runpod.apiKey)("DELETE", `/pods/${r.instance_id}`)
  : vastApi(cfg.vast.apiKey)("DELETE", `/instances/${r.instance_id}/`);

const set = (id, fields) => {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE jobs SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE id = ?`).run(...Object.values(fields), now(), id);
};

/**
 * Shares for one round. Total = how much the round lowered hidden-test loss (micro-units), split by each member's
 * Shapley value (from train.py). Negative values count as zero: data that adds nothing earns nothing.
 */
export function score({ prev_loss, full_loss, shapley }) {
  const micro = (x) => BigInt(Math.max(0, Math.round(x * 1e6)));
  const total = micro(prev_loss - full_loss);
  const marg = Object.entries(shapley).map(([account, v]) => [account, micro(v)]);
  const sum = marg.reduce((s, [, m]) => s + m, 0n);
  if (total === 0n || sum === 0n) return [];
  return marg.map(([account, m]) => ({ account, improvementMicro: total * m / sum }))
    .filter((r) => r.improvementMicro > 0n);
}

// Runs train.py / remote.py; each stdout line is a progress line for the job log.
function run(cmd, args, onLine, cwd) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PYTHONUNBUFFERED: "1" } });
    let buf = "";
    p.stdout.on("data", (d) => { buf += d; const lines = buf.split(/\r?\n/); buf = lines.pop(); lines.filter(Boolean).forEach(onLine); });
    let err = "";
    p.stderr.on("data", (d) => { err = (err + d).slice(-4000); process.stderr.write(d); });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${args[0].split(/[\\/]/).at(-1)} exited ${code}: ${err.trim().split("\n").at(-1)}`))));
  });
}

async function runJob(job) {
  const id = BigInt(job.model_id);
  const m = await read("getModel", [id]);
  if (m.rounds >= job.round) { // already on-chain (e.g. crash after submit)
    return set(job.id, { state: "done" });
  }
  if (m.rounds !== job.round - 1) throw new Error(`chain is at round ${m.rounds}, job wants ${job.round}`);

  // Only current members' data is used; uploads from people who left are excluded.
  const rows = db.prepare("SELECT account FROM data WHERE model_id = ?").all(job.model_id);
  const members = [], excluded = [];
  for (const { account } of rows) {
    ((await read("getContributor", [id, account])).status === MEMBER ? members : excluded).push(account);
  }
  if (!members.length) throw new Error("no waiting data from current members");

  const log = [];
  const say = (line) => { log.push(line); set(job.id, { log: JSON.stringify(log.slice(-200)) }); };
  set(job.id, { state: "preparing", members: JSON.stringify(members) });
  // The round runs in tmp with relative paths, so the same folder works here and on a rented machine.
  const tmp = mkdtempSync(join(tmpdir(), "round-"));
  try {
    const write = (name, buf) => { writeFileSync(join(tmp, name), buf); return name; };
    const via = viaOf(m.baseModel);
    if (m.rounds > 0) cpSync(paths.adapter(job.model_id, m.rounds), join(tmp, "prev"), { recursive: true });
    const spec = {
      base_model: m.baseModel, via,
      prev_adapter: m.rounds > 0 ? "prev" : null,
      members: members.map((a) => ({ account: a, path: write(`${a}.jsonl`, open(paths.data(job.model_id, a))) })),
      test_path: write("test.jsonl", open(paths.test(job.model_id))),
      out_dir: "out",
      lora_rank: cfg.lora.rank, lora_targets: cfg.lora.targets.split(","),
      seed: job.model_id * 1000 + job.round,
      trainer: db.prepare("SELECT trainer FROM tests WHERE model_id = ?").get(job.model_id)?.trainer ?? "sft",
    };
    write("spec.json", JSON.stringify(spec));
    const onLine = (line) => { if (line.startsWith("device ")) set(job.id, { gpu: line.slice(7) }); else say(line); };
    const started = Date.now();
    if (via) { // bigger models train on the provider's GPUs
      set(job.id, { state: "training" });
      await run(cfg.python, [cfg.remoteScript, "spec.json"], onLine, tmp);
    } else if (provider) {
      await onRentedGpu(job, tmp, say, onLine);
    } else {
      set(job.id, { state: "training" });
      await run(cfg.python, [cfg.trainScript, "spec.json"], onLine, tmp);
    }
    spec.out_dir = join(tmp, "out");
    const seconds = Math.round((Date.now() - started) / 100) / 10;

    const res = JSON.parse(readFileSync(join(spec.out_dir, "result.json"), "utf8"));
    set(job.id, { gpu: res.device, base_loss: res.prev_loss, new_loss: res.full_loss,
      result: JSON.stringify({ excluded, improvement: res.shapley, gpu: res.device, seconds, cost_usd: null }) });
    const adapterDir = join(spec.out_dir, "adapter");
    // Weights on this vault, or for provider models the pointer to them (remote.json).
    const weights = existsSync(join(adapterDir, "adapter_model.safetensors")) ? "adapter_model.safetensors" : "remote.json";
    const p = {
      modelId: id, round: job.round,
      adapterHash: keccak256(readFileSync(join(adapterDir, weights))),
      baseEvalMilli: Math.round(res.base_loss * 1000), evalMilli: Math.round(res.full_loss * 1000),
      results: score(res),
    };
    const dest = paths.adapter(job.model_id, job.round);
    mkdirSync(dirname(dest), { recursive: true });
    drop(dest);
    renameSync(adapterDir, dest); // keep weights before the chain points at them

    set(job.id, { state: "recording" });
    const { domain } = await eip712();
    const signature = await wallet.signTypedData({ domain, types: ROUND_TYPES, primaryType: "Round", message: p });
    const tx = await wallet.writeContract({ address: cfg.contract, abi, functionName: "submitRound", args: [p, signature] });
    set(job.id, { tx });
    const receipt = await pub.waitForTransactionReceipt({ hash: tx });
    if (receipt.status !== "success") throw new Error(`submitRound reverted in ${tx}`);

    for (const a of members) {
      drop(paths.data(job.model_id, a));
      db.prepare("DELETE FROM data WHERE model_id = ? AND account = ?").run(job.model_id, a);
    }
    set(job.id, { state: "done" });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// Round on a rented GPU: upload the round folder and the worker code, train, download out/, destroy the machine.
async function onRentedGpu(job, tmp, say, onLine) {
  const keyPath = cfg[provider].sshKey;
  if (!keyPath) throw new Error("no SSH key set (VAST_SSH_KEY or RUNPOD_SSH_KEY): the vault cannot reach a rented GPU");
  set(job.id, { state: "renting" });
  const rentedAt = Date.now();
  const m = provider === "runpod"
    ? await rentRunpod(runpodApi(cfg.runpod.apiKey), { ...cfg.runpod, publicKey: readFileSync(`${keyPath}.pub`, "utf8").trim() }, say)
    : await rent(vastApi(cfg.vast.apiKey), cfg.vast, say);
  const rental = () => {
    const seconds = Math.round((Date.now() - rentedAt) / 1000);
    return JSON.stringify({ provider, gpu: m.gpu, dph: m.dph, instance_id: m.id, seconds, cost_usd: Math.round(m.dph * seconds / 3.6) / 1000 });
  };
  set(job.id, { rental: rental() });
  try {
    const sh = shell(m, keyPath);
    await sh.ready();
    const workerDir = dirname(cfg.trainScript);
    cpSync(workerDir, join(tmp, "worker"), { recursive: true, filter: (f) => !f.includes("__pycache__") });
    await sh.put(tmp, "/root/round");
    set(job.id, { state: "training" });
    say("training on the rented GPU");
    // PIP_BREAK_SYSTEM_PACKAGES: Ubuntu 24.04 images (RunPod) refuse pip into the system Python otherwise; the pod is thrown away after.
    await sh.ssh("cd /root/round && PIP_BREAK_SYSTEM_PACKAGES=1 python3 -m pip install -q transformers peft >/dev/null && PYTHONUNBUFFERED=1 python3 worker/train.py spec.json", onLine);
    await sh.get("/root/round/out", tmp);
  } finally {
    await m.destroy();
    set(job.id, { rental: rental() });
  }
}

const ROUND_TYPES = {
  Result: [{ name: "account", type: "address" }, { name: "improvementMicro", type: "uint64" }],
  Round: [
    { name: "modelId", type: "uint256" }, { name: "round", type: "uint32" }, { name: "adapterHash", type: "bytes32" },
    { name: "baseEvalMilli", type: "uint32" }, { name: "evalMilli", type: "uint32" }, { name: "results", type: "Result[]" },
  ],
};
let domainCache;
async function eip712() {
  if (!domainCache) {
    const [, name, version, chainId, verifyingContract] = await read("eip712Domain");
    domainCache = { domain: { name, version, chainId: Number(chainId), verifyingContract } };
  }
  return domainCache;
}

async function loop() {
  // A job left mid-way by a crash is retried from the start; runJob() is safe to rerun.
  const left = db.prepare("SELECT id, rental FROM jobs WHERE state IN ('preparing','renting','training','recording')").all();
  for (const j of left) { // a machine rented before the crash keeps billing: destroy it
    const r = j.rental && JSON.parse(j.rental);
    if (r?.instance_id && cfg[r.provider ?? "vast"]?.apiKey) await terminate(r).catch((e) => console.error(e.message));
  }
  db.prepare("UPDATE jobs SET state = 'queued', rental = NULL WHERE state IN ('preparing','renting','training','recording')").run();
  for (;;) {
    const job = db.prepare("SELECT * FROM jobs WHERE state = 'queued' ORDER BY id LIMIT 1").get();
    if (!job) { await new Promise((r) => setTimeout(r, 3000)); continue; }
    console.log(`round ${job.round} of model ${job.model_id}: start`);
    try { await runJob(job); console.log(`round ${job.round} of model ${job.model_id}: done`); }
    catch (e) { console.error(e); set(job.id, { state: "failed", error: String(e.message ?? e).slice(0, 500) }); }
  }
}

if (process.argv[1]?.endsWith("worker.mjs")) loop();
