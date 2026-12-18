"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { parseEventLogs } from "viem";
import { Button, Notice, stageText, useLoad } from "@/components/ui";
import { abi } from "@/lib/abi";
import { explain, pub, tokenInfo } from "@/lib/chain";
import { config, ETH } from "@/lib/config";
import { parseUnits } from "@/lib/core";
import { vault } from "@/lib/vault";
import { useWallet } from "@/lib/wallet";

type Currency = "usd" | "eth" | "free";

export default function CreatePage() {
  const w = useWallet();
  const router = useRouter();
  const { data: info, error: infoError } = useLoad(() => vault.info(), []);
  const [f, setF] = useState({ name: "", domain: "", description: "", base: "", custom: "", join: "approval", currency: (config.usdToken ? "usd" : "eth") as Currency, price: "" });
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [usd, setUsd] = useState<{ symbol: string; decimals: number }>();
  useEffect(() => { if (config.usdToken) tokenInfo(config.usdToken).then(setUsd).catch(() => {}); }, []);
  useEffect(() => { if (info?.bases.length && !f.base) setF((x) => ({ ...x, base: info.bases[0].id })); }, [info, f.base]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const checkCustom = async () => {
    setCheck(null);
    try {
      const r = await vault.checkBase(f.custom.trim());
      if (r.ok) { setF({ ...f, base: r.id! }); setCheck({ ok: true, text: `${r.id} works here (${((r.params ?? 0) / 1e6).toFixed(0)}M parameters).` }); }
      else setCheck({ ok: false, text: `${r.reason}.` });
    } catch (e) { setCheck({ ok: false, text: explain(e) }); }
  };

  const token = f.currency === "usd" ? usd : { symbol: "ETH", decimals: 18 };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (!info?.approved) throw new Error("The vault is offline right now, so models cannot be created. Try again later.");
      const queryPrice = f.currency === "free" ? 0n : parseUnits(f.price || "x", token!.decimals);
      if (f.currency !== "free" && queryPrice === 0n) throw new Error("Enter a price above 0, or choose Free.");
      if (!(await w.requireAddress())) return;
      const hash = await w.write({ functionName: "createModel", args: [{
        name: f.name.trim(), domain: f.domain.trim(), description: f.description.trim(), baseModel: f.base,
        payToken: f.currency === "usd" ? (config.usdToken as `0x${string}`) : ETH, vault: info.vault, queryPrice, joinPolicy: f.join === "approval" ? 1 : 0,
      }] }, (s) => setBusy(stageText(s)));
      const receipt = await pub.getTransactionReceipt({ hash });
      const [ev] = parseEventLogs({ abi, logs: receipt.logs, eventName: "ModelCreated" });
      router.push(`/models/${ev.args.modelId}`);
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(null);
    }
  };

  const ready = f.name.trim() && f.domain.trim() && f.description.trim() && f.base && (f.currency === "free" || f.price);
  return (
    <div>
    <div className="grid gap-14 lg:grid-cols-[1.5fr_1fr]">
      <form onSubmit={submit} className="flex flex-col gap-8">
        <div className="measure">
        <h1 className="t-h1">Create a model</h1>
          <p className="t-lead mt-4 text-muted">Pick a niche and an open model to start from. People who know the niche join and upload examples, the vault trains it, and everyone whose data improved it owns a share.</p>
        </div>
        {infoError && <Notice tone="error">The vault is not reachable right now: {infoError}</Notice>}
        {info && !info.approved && <Notice tone="error">This vault is not approved on-chain right now, so new models cannot use it.</Notice>}

        <div className="grid gap-5 md:grid-cols-2">
          <label className="flex flex-col gap-1.5"><span className="font-semibold">Name</span>
            <input className="field" required maxLength={64} value={f.name} onChange={set("name")} placeholder="Helix" /></label>
          <label className="flex flex-col gap-1.5"><span className="font-semibold">Niche</span>
            <input className="field" required maxLength={64} value={f.domain} onChange={set("domain")} placeholder="genetics" />
            <span className="t-small text-muted">One or two words.</span></label>
        </div>
        <label className="flex flex-col gap-1.5"><span className="font-semibold">What it should be good at</span>
          <textarea className="field min-h-28" required maxLength={2000} value={f.description} onChange={set("description")}
            placeholder="Which gene causes a condition, how it is inherited, and what it does to the body." /></label>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 font-semibold">Start from an open model</legend>
          {!info && !infoError && <p className="text-muted">Loading the models this vault can train…</p>}
          {info && [...new Set(info.bases.map((b) => b.via ?? ""))].map((via) => (
            <div key={via} className="flex flex-col gap-2">
              {via && <p className="t-small mt-2 text-muted">Bigger models, trained and answered on {via}</p>}
              <div className="grid gap-3 md:grid-cols-3">
                {info.bases.filter((b) => (b.via ?? "") === via).map((b) => (
                  <label key={b.id} className={`cursor-pointer rounded-md border p-3 ${f.base === b.id ? "border-signal ring-1 ring-signal" : "border-transparent bg-[color-mix(in_srgb,var(--ink)_5%,var(--panel))] hover:border-signal"}`}>
                    <input type="radio" name="base" className="sr-only" checked={f.base === b.id} onChange={() => setF({ ...f, base: b.id })} />
                    <span className="block font-semibold">{b.name}</span>
                    <span className="t-small text-muted">{b.by} · {b.note.replace(` · on ${via}`, "")}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-1 flex-col gap-1.5"><span className="t-small text-muted">Or another Hugging Face model</span>
              <input className="field" value={f.custom} onChange={set("custom")} placeholder="owner/model" /></label>
            <Button type="button" quiet onClick={checkCustom} disabled={!f.custom.trim()}>Check</Button>
          </div>
          {check && <Notice tone={check.ok ? "ok" : "error"}>{check.text}</Notice>}
          {info && <p className="t-small text-muted">Selected: <code>{f.base}</code>. This vault runs open models up to {(info.max_base_params / 1e9).toFixed(1)}B parameters.</p>}
        </fieldset>

        <fieldset>
          <legend className="mb-3 font-semibold">Who can join the group</legend>
          <div className="grid gap-3 md:grid-cols-2">
            {[["approval", "By application", "You accept or reject each person who applies."], ["open", "Anyone", "Anyone can join and upload. Data that does not help still earns nothing."]].map(([k, t, d]) => (
              <label key={k} className={`cursor-pointer rounded-md border p-3 ${f.join === k ? "border-signal ring-1 ring-signal" : "border-transparent bg-[color-mix(in_srgb,var(--ink)_5%,var(--panel))] hover:border-signal"}`}>
                <input type="radio" name="join" className="sr-only" checked={f.join === k} onChange={() => setF({ ...f, join: k })} />
                <span className="block font-semibold">{t}</span><span className="t-small text-muted">{d}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-3 font-semibold">Price per question</legend>
          <div className="grid gap-3 md:grid-cols-3">
            {([["usd", `In ${usd?.symbol ?? "dollars"}`, "A stable dollar price."], ["eth", "In ETH", "Paid in the chain's ETH."], ["free", "Free", "Anyone can ask. No fee is taken."]] as const)
              .filter(([k]) => k !== "usd" || config.usdToken).map(([k, t, d]) => (
              <label key={k} className={`cursor-pointer rounded-md border p-3 ${f.currency === k ? "border-signal ring-1 ring-signal" : "border-transparent bg-[color-mix(in_srgb,var(--ink)_5%,var(--panel))] hover:border-signal"}`}>
                <input type="radio" name="currency" className="sr-only" checked={f.currency === k} onChange={() => setF({ ...f, currency: k })} />
                <span className="block font-semibold">{t}</span><span className="t-small text-muted">{d}</span>
              </label>
            ))}
          </div>
          {f.currency !== "free" && (
            <label className="mt-4 flex max-w-xs flex-col gap-1.5"><span className="t-small font-semibold">Price ({token?.symbol ?? "…"})</span>
              <input className="field" inputMode="decimal" value={f.price} onChange={set("price")} placeholder={f.currency === "usd" ? "0.05" : "0.0001"} /></label>
          )}
          <p className="t-small mt-2 text-muted">95% goes to the owners by share and 5% to the platform. You can change the price later.</p>
        </fieldset>

        <div className="flex flex-wrap items-center gap-4">
          <Button type="submit" disabled={!ready || !!busy || !info?.approved}>Create model</Button>
          {busy && <span className="t-small text-muted" aria-live="polite">{busy}</span>}
        </div>
        {error && <Notice tone="error">{error}</Notice>}
      </form>

      <aside className="card self-start p-6 lg:mt-24">
        <h2 className="t-h2 mb-5">What happens next</h2>
        <ol className="flex flex-col gap-4">
          {[
            "You hand the vault a hidden test that only it can read: a few questions with the right answers.",
            "People who know the niche join your group and upload their examples.",
            "You start a training round. The vault trains on everyone's data, free for you.",
            "Each member gets shares equal to how much their data improved the model on the hidden test, recorded on-chain.",
            "Anyone, AI agents included, pays per question or asks for free. 95% goes to the owners by share.",
          ].map((t, i) => (
            <li key={i} className="grid grid-cols-[2rem_1fr] gap-2"><span aria-hidden className="font-serif text-2xl leading-none text-signal">{i + 1}</span><span>{t}</span></li>
          ))}
        </ol>
      </aside>
    </div>
    </div>
  );
}
