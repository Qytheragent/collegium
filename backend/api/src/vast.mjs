// Rents one GPU on vast.ai for a training round, runs the round on it over SSH, and destroys it afterwards.
// REST API v0 (https://docs.vast.ai/api-reference). Needs VAST_API_KEY and VAST_SSH_KEY (its public half on the account).
import { spawn } from "node:child_process";

const BASE = "https://console.vast.ai/api/v0";
const DEAD = ["exited", "unknown", "offline"];

export function vastApi(key, f = fetch) {
  return async (method, path, body) => {
    const r = await f(`${BASE}${path}`, {
      method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.success === false) throw new Error(`vast.ai ${method} ${path}: ${j.msg ?? j.error ?? r.status}`);
    return j;
  };
}

/** Cheapest fitting offer that accepts us; resolves once SSH details are known. Returns {id, gpu, dph, host, port, destroy}. */
export async function rent(api, opts, say, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), timeoutMs = 15 * 60_000 } = {}) {
  const { offers } = await api("POST", "/bundles/", {
    verified: { eq: true }, rentable: { eq: true }, rented: { eq: false }, num_gpus: { eq: 1 },
    gpu_ram: { gte: opts.minGpuRamMb }, dph_total: { lte: opts.maxDph }, cuda_max_good: { gte: 12.4 },
    type: "ondemand", order: [["dph_total", "asc"]], limit: 5,
  });
  if (!offers?.length) throw new Error(`no GPU for rent under $${opts.maxDph}/hour`);
  for (const offer of offers) {
    const made = await api("PUT", `/asks/${offer.id}/`, {
      image: opts.image, disk: 30, runtype: "ssh", label: "collegium-round", target_state: "running", cancel_unavail: true,
    }).catch(() => null); // taken by someone else meanwhile: try the next offer
    if (!made?.new_contract) continue;
    const id = made.new_contract;
    const destroy = async () => {
      for (let i = 0; i < 5; i++) {
        try { await api("DELETE", `/instances/${id}/`); return say(`machine ${id} destroyed`); } catch { await sleep(5000); }
      }
      say(`could not destroy machine ${id}: destroy it in the vast.ai console`);
    };
    say(`rented ${offer.gpu_name} at $${offer.dph_total.toFixed(3)}/hour (instance ${id})`);
    try {
      let last;
      for (const end = Date.now() + timeoutMs; Date.now() < end; await sleep(10_000)) {
        const { instances: x } = await api("GET", `/instances/${id}/`);
        const status = x?.actual_status ?? null;
        if (status && status !== last) say(`machine status: ${(last = status)}`);
        if (DEAD.includes(status)) throw new Error(`the rented machine stopped (${status})`);
        if (status === "running" && x.ssh_host && x.ssh_port) return { id, gpu: offer.gpu_name, dph: offer.dph_total, host: x.ssh_host, port: x.ssh_port, destroy };
      }
      throw new Error("the rented machine did not start in 15 minutes");
    } catch (e) { await destroy(); throw e; }
  }
  throw new Error("no GPU offer could be rented");
}

const NULL = process.platform === "win32" ? "NUL" : "/dev/null";
/** ssh / scp to the rented machine. The machine is fresh each round, so its host key is not pinned. */
export function shell(m, keyPath) {
  const common = ["-i", keyPath, "-o", "StrictHostKeyChecking=no", "-o", `UserKnownHostsFile=${NULL}`, "-o", "LogLevel=ERROR", "-o", "ConnectTimeout=20"];
  const go = (cmd, args, onLine = () => {}) => new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let buf = "", err = "";
    p.stdout.on("data", (d) => { buf += d; const l = buf.split(/\r?\n/); buf = l.pop(); l.filter(Boolean).forEach(onLine); });
    p.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}: ${err.trim().split("\n").at(-1) ?? ""}`))));
  });
  const ssh = (command, onLine) => go("ssh", [...common, "-p", String(m.port), `root@${m.host}`, command], onLine);
  return {
    ssh,
    put: (local, remote) => go("scp", [...common, "-P", String(m.port), "-r", local, `root@${m.host}:${remote}`]),
    get: (remote, local) => go("scp", [...common, "-P", String(m.port), "-r", `root@${m.host}:${remote}`, local]),
    async ready(sleep = (ms) => new Promise((r) => setTimeout(r, ms))) { // sshd can lag "running" by a minute
      for (let i = 0; ; i++) { try { return await ssh("true"); } catch (e) { if (i === 17) throw e; await sleep(10_000); } }
    },
  };
}
