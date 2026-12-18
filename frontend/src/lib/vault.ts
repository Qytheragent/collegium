// Calls to the vault API (backend/api), proxied at /api/vault by next.config.ts.
import type { Trainer } from "./core";

export type VaultInfo = {
  vault: `0x${string}`; box_key: string; code_hash: string; approved: boolean; contract: string; chain_id: number;
  bases: { id: string; name: string; by: string; note: string; params: number; via?: string }[]; max_base_params: number;
  training: { lora_rank: number; lora_targets: string };
};
export type Waiting = { account: string; rows: number; sha256: string; uploaded_at: number };
export type Job = {
  id: number; model_id: number; round: number; state: string; members: string[]; log: string[]; error: string | null;
  rental: { provider: string; gpu: string; dph: number; instance_id: number; seconds: number; cost_usd: number } | null;
  result: {
    base_loss: number; new_loss: number; tx: string | null; excluded: string[]; improvement: Record<string, number>;
    gpu: string | null; seconds: number | null; cost_usd: number | null;
  } | null;
  created: number; updated: number;
};

async function call<T>(method: string, path: string, init: { body?: BodyInit; json?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api/vault${path}`, {
    method,
    headers: init.json !== undefined ? { "content-type": "application/json" } : init.body ? { "content-type": "application/octet-stream" } : undefined,
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
  }).catch(() => { throw new Error("The vault is not reachable right now. Try again in a minute."); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : "The vault refused. Try again later.");
  return data as T;
}

export const vault = {
  info: () => call<VaultInfo>("GET", "/info"),
  checkBase: (id: string) => call<{ ok: boolean; reason: string; id: string; params: number | null; model_type: string | null; license: string | null }>("GET", `/bases/check?id=${encodeURIComponent(id)}`),
  waiting: (id: number) => call<{ waiting: Waiting[] }>("GET", `/models/${id}/data`).then((r) => r.waiting ?? []),
  myWaiting: (id: number, account: string) => call<{ waiting: Waiting | null }>("GET", `/models/${id}/data?account=${account}`).then((r) => r.waiting),
  upload: (id: number, account: string, signature: string, file: Uint8Array) =>
    call<{ rows: number }>("POST", `/models/${id}/data?account=${account}&signature=${signature}`, { body: file as BodyInit }),
  removeData: (id: number, account: string, ts: number, signature: string) =>
    call<{ deleted: boolean }>("DELETE", `/models/${id}/data?account=${account}&ts=${ts}&signature=${signature}`),
  testStatus: (id: number) => call<{ has_test: boolean; questions: number; trainer: Trainer }>("GET", `/models/${id}/test`),
  setTest: (id: number, sealed: string, signature: string, trainer: Trainer) => call<{ questions: number }>("POST", `/models/${id}/test`, { json: { sealed, signature, trainer } }),
  jobs: (id: number) => call<Job[]>("GET", `/models/${id}/jobs`),
  train: (id: number, ts: number, signature: string) => call<{ round: number }>("POST", `/models/${id}/train`, { json: { ts, signature } }),
  ask: (id: number, body: { question: string; payment_tx?: string; payer?: string }) =>
    call<{ answer: string; trained: boolean }>("POST", `/models/${id}/ask`, { json: body }),
  settings: () => call<{ ca: string }>("GET", "/settings"),
  setCa: (password: string, ca: string) => call<{ ca: string }>("POST", "/admin/ca", { json: { password, ca } }),
  askBase: (id: number, question: string) => call<{ answer: string; base_model: string }>("POST", `/models/${id}/ask-base`, { json: { question } }),
};
