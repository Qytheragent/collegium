// Rents one GPU pod on RunPod for a training round; same contract as vast.mjs rent(), so worker.mjs can use either.
// REST API v2 (https://docs.runpod.io/api-reference). Needs RUNPOD_API_KEY (Pods read+write, Catalog read) and an SSH key pair.

const BASE = "https://api.runpod.io/v2";
const DEAD = ["EXITED", "ERROR", "TERMINATED"];

export function runpodApi(key, f = fetch) {
  return async (method, path, body) => {
    const r = await f(`${BASE}${path}`, {
      method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    });
    const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(`RunPod ${method} ${path}: ${j.message ?? j.error ?? j.errors?.[0]?.message ?? r.status}`), { status: r.status });
    return j;
  };
}

/** Cheapest fitting GPU type that has capacity; resolves once direct SSH is up. Returns {id, gpu, dph, host, port, destroy}. */
export async function rent(api, opts, say, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), timeoutMs = 15 * 60_000 } = {}) {
  const cloud = opts.cloud; // SECURE or COMMUNITY
  const price = (g) => g.price?.[cloud.toLowerCase()];
  const { gpus = [] } = await api("GET", "/catalog/gpus"); // a cloud filter here needs include=AVAILABILITY: filter below
  const fits = gpus.filter((g) => g[cloud.toLowerCase()] && g.manufacturer === "NVIDIA" // the image is CUDA
    && g.memory * 1024 >= opts.minGpuRamMb && price(g) > 0 && price(g) <= opts.maxDph)
    .sort((a, b) => price(a) - price(b)).slice(0, 6);
  if (!fits.length) throw new Error(`no GPU for rent under $${opts.maxDph}/hour`);
  next: for (const g of fits) {
    let pod;
    try {
      pod = await api("POST", "/pods", {
        name: "collegium-round", image: opts.image, cloud, disk: 30, ports: ["22/tcp"], startSsh: true,
        gpu: { id: g.id, count: 1, minCudaVersion: opts.minCuda },
        // RunPod images read the public key from one of these, depending on the image version
        env: { PUBLIC_KEY: opts.publicKey, SSH_PUBLIC_KEY: opts.publicKey },
      });
    } catch (e) {
      if (e.status === 402) throw new Error("RunPod balance is too low: top up in the RunPod console");
      if (e.status === 422 || e.status === 401) throw e; // our request or key is wrong: another GPU will not help
      continue; // no capacity for this GPU type: try the next one
    }
    const id = pod.id;
    const destroy = async () => {
      for (let i = 0; i < 5; i++) {
        try { await api("DELETE", `/pods/${id}`); return say(`machine ${id} destroyed`); } catch (e) { if (e.status === 404) return; await sleep(5000); }
      }
      say(`could not destroy machine ${id}: terminate it in the RunPod console`);
    };
    const dph = pod.cost ?? price(g);
    say(`rented ${g.name ?? g.id} at $${dph.toFixed(3)}/hour (pod ${id})`);
    try {
      let last, runningPolls = 0;
      for (const end = Date.now() + timeoutMs; Date.now() < end; await sleep(10_000)) {
        const x = await api("GET", `/pods/${id}`);
        if (x.status && x.status !== last) say(`machine status: ${(last = x.status).toLowerCase()}`);
        if (DEAD.includes(x.status)) throw new Error(`the rented machine stopped (${x.status.toLowerCase()})`);
        const port22 = x.runtime?.ports?.find((p) => p.private === 22);
        const host = x.ssh?.direct?.host ?? port22?.ip, port = x.ssh?.direct?.port ?? port22?.public;
        if (x.status === "RUNNING" && host && port) return { id, gpu: g.name ?? g.id, dph, host, port, destroy };
        // Some hosts have no public IP, so only RunPod's SSH proxy works, and it cannot copy files: try another GPU.
        if (x.status === "RUNNING" && ++runningPolls >= 18) { say(`pod ${id} has no public SSH port, trying another GPU`); await destroy(); continue next; }
      }
      throw new Error("the rented machine did not start in 15 minutes");
    } catch (e) { await destroy(); throw e; }
  }
  throw new Error("no GPU could be rented on RunPod right now");
}
