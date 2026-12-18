// Pure helpers shared by pages and tests. No app imports here, so `node --test` can load this file directly.
import nacl from "tweetnacl";
import { blake2b } from "@noble/hashes/blake2.js";

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const buf = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** On-chain fingerprint of a paid question: sha256 of its UTF-8 text. The question itself never goes on-chain. */
export const queryHash = async (question: string) => `0x${await sha256Hex(question)}` as `0x${string}`;

/** The exact texts the vault expects users to sign (personal_sign). Must match backend/api/src/core.mjs. */
export function messages(prefix: string, contract: string, chainId: number) {
  const where = (id: bigint | number) => `model ${id} on contract ${contract.toLowerCase()} (chain ${chainId})`;
  return {
    upload: (id: bigint | number, sha: string) => `${prefix}: upload training data for ${where(id)}. File sha256 ${sha}`,
    remove: (id: bigint | number, ts: number) => `${prefix}: delete my waiting training data for ${where(id)} at ${ts}`,
    train: (id: bigint | number, ts: number) => `${prefix}: start a training round of ${where(id)} at ${ts}`,
    test: (id: bigint | number, sha: string, trainer: Trainer) => `${prefix}: set the hidden test set of ${where(id)}. Sealed file sha256 ${sha}. Trainer ${trainer}`,
  };
}

/** Seals a file to the vault's box_key: ephemeralPk || nacl.box(file), nonce = blake2b-192(ephemeralPk || box_key). */
export function sealToVault(file: Uint8Array, boxKeyHex: string): Uint8Array {
  const pk = Uint8Array.from(boxKeyHex.replace(/^0x/, "").match(/.{2}/g)!.map((h) => parseInt(h, 16)));
  const eph = nacl.box.keyPair();
  const both = new Uint8Array(64);
  both.set(eph.publicKey, 0);
  both.set(pk, 32);
  const nonce = blake2b(both, { dkLen: 24 });
  const boxed = nacl.box(file, nonce, pk, eph.secretKey);
  eph.secretKey.fill(0);
  const out = new Uint8Array(32 + boxed.length);
  out.set(eph.publicKey, 0);
  out.set(boxed, 32);
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}

export const LIMITS = { maxBytes: 16 * 1024 * 1024, minLines: 5, maxLines: 20000, maxTestLines: 500, note: 500, question: 4000 };

/** How a model learns: "sft" from example answers, "grpo" from rewards on trading calls. */
export type Trainer = "sft" | "grpo";
// Same pattern as the vault (core.mjs TRADE_ANSWER) and the trainer (worker/grpo.py).
export const TRADE_ANSWER = /^(LONG|SHORT|FLAT)\. Next 4h: [+-]?\d+(\.\d+)?%, funding [+-]?\d+(\.\d+)?%\.?$/;
export const TRADE_EXAMPLE = `{"q": "SOL-USD perp, 2026-11-20 08:00 UTC. Price 142. Down 9% in 3 days, funding negative.", "a": "LONG. Next 4h: +2.10%, funding -0.0030%."}`;

/** Checks a .jsonl file of {"q","a"} lines. Returns the number of examples or throws with the first bad line. */
export function checkJsonl(bytes: Uint8Array, maxLines = LIMITS.maxLines, trainer: Trainer = "sft"): number {
  if (bytes.length === 0) throw new Error("The file is empty.");
  if (bytes.length > LIMITS.maxBytes) throw new Error("The file is larger than 16 MB.");
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { throw new Error("The file is not UTF-8 text."); }
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
  if (lines.length < LIMITS.minLines || lines.length > maxLines)
    throw new Error(`Use ${LIMITS.minLines} to ${maxLines.toLocaleString("en-US")} examples. This file has ${lines.length}.`);
  lines.forEach((line, i) => {
    let o: unknown;
    try { o = JSON.parse(line); } catch { throw new Error(`Line ${i + 1} is not valid JSON.`); }
    const r = o as { q?: unknown; a?: unknown };
    if (!r || typeof r.q !== "string" || typeof r.a !== "string" || !r.q.trim() || !r.a.trim())
      throw new Error(`Line ${i + 1} needs a non-empty "q" and "a".`);
    if (trainer === "grpo" && !TRADE_ANSWER.test(r.a.trim()))
      throw new Error(`Line ${i + 1}: "a" must look like "LONG. Next 4h: +2.10%, funding -0.0030%." (LONG, SHORT or FLAT, then what really happened).`);
  });
  return lines.length;
}

/** Percent the hidden-test error dropped from the open model, or null before the first round. */
export const betterBy = (rounds: number, baseEvalMilli: number, evalMilli: number) =>
  rounds > 0 && baseEvalMilli > 0 ? Math.round((1 - evalMilli / baseEvalMilli) * 100) : null;

/** Formats a token amount without floating point. Trims trailing zeros, keeps up to `max` decimals. */
export function formatUnits(v: bigint, decimals: number, max = 6): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = (a / base).toLocaleString("en-US");
  const frac = (a % base).toString().padStart(decimals, "0").slice(0, max).replace(/0+$/, "");
  if (!frac && a !== 0n && a < base) return `${neg ? "-" : ""}<0.${"0".repeat(max - 1)}1`; // dust is not zero
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/** Parses a decimal string into base units. Throws on bad input or too many decimals. */
export function parseUnits(s: string, decimals: number): bigint {
  const t = s.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error("Enter a number like 0.01.");
  const [w, f = ""] = t.split(".");
  if (f.length > decimals) throw new Error(`Use at most ${decimals} decimals.`);
  return BigInt(w) * 10n ** BigInt(decimals) + BigInt(f.padEnd(decimals, "0") || "0");
}

export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export const sharePct = (shares: bigint, total: bigint) => (total === 0n ? 0 : Number((shares * 10000n) / total) / 100);

export const JOB_STATES: Record<string, string> = {
  queued: "Waiting for compute", preparing: "Preparing", renting: "Setting up compute", training: "Training",
  recording: "Recording the results on-chain", done: "Done", failed: "Failed",
};
