"use client";
import { useCallback, useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { txUrl } from "@/lib/chain";
import { formatUnits, sharePct } from "@/lib/core";

export function Button({ quiet, className = "", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { quiet?: boolean }) {
  const look = quiet
    ? "bg-[color-mix(in_srgb,var(--ink)_7%,var(--paper))] text-ink hover:text-signal"
    : "bg-signal text-signal-ink hover:brightness-110";
  return <button {...p} className={`inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 font-medium transition-[filter,color] disabled:cursor-not-allowed disabled:opacity-45 ${look} ${className}`} />;
}

export const Arrow = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M2 8h11M9 4l4 4-4 4" /></svg>
);

export function Notice({ tone = "info", children }: { tone?: "info" | "ok" | "error"; children: ReactNode }) {
  const color = tone === "error" ? "border-bad text-bad" : tone === "ok" ? "border-ok text-ok" : "border-grid text-muted";
  return <p role={tone === "error" ? "alert" : "status"} className={`t-small border-l-2 pl-3 ${color}`}>{children}</p>;
}

/** A page's own heading: a serif title and one plain sentence. */
export function PageHead({ title, lead, children }: { title: ReactNode; lead?: ReactNode; children?: ReactNode }) {
  return (
    <div className="measure">
      <h1 className="t-h1">{title}</h1>
      {lead && <p className="t-lead mt-4 text-muted">{lead}</p>}
      {children}
    </div>
  );
}

/** Centered section heading for long pages, as on the home page. */
export function SectionHead({ title, lead }: { title: ReactNode; lead?: ReactNode }) {
  return (
    <div className="mb-14 grid gap-6 md:grid-cols-[1.1fr_1fr] md:items-end [&>h2]:text-balance">
      <h2 className="t-h1">{title}</h2>
      {lead && <p className="t-lead text-muted md:pb-1.5">{lead}</p>}
    </div>
  );
}

export function Section({ title, aside, children, className = "" }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card p-6 md:p-7 ${className}`}>
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-serif text-[1.75rem] leading-tight">{title}</h2>
        {aside && <div className="t-small text-muted">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

export function TxLink({ hash, children = "View transaction" }: { hash: string; children?: ReactNode }) {
  const url = txUrl(hash);
  return url
    ? <a className="underline decoration-line underline-offset-4 hover:decoration-ink" href={url} target="_blank" rel="noreferrer">{children}</a>
    : <span className="t-num" title={hash}>{children}: {hash.slice(0, 10)}…</span>;
}

export const Amount = ({ v, token }: { v: bigint; token?: { symbol: string; decimals: number } }) =>
  token ? <span className="t-num">{formatUnits(v, token.decimals)} {token.symbol}</span> : <span className="text-muted">…</span>;

const SHARE_COLORS = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)"];
/** Who owns the model: one bar, one segment per owner, widths by share. The site's signature element. */
export function OwnershipStrip({ owners, total, height = 10, label = true }: {
  owners: { account: string; shares: bigint }[]; total: bigint; height?: number; label?: boolean;
}) {
  const sorted = [...owners].filter((o) => o.shares > 0n).sort((a, b) => (b.shares > a.shares ? 1 : -1));
  const shown = sorted.slice(0, 4);
  const rest = sorted.slice(4).reduce((s, o) => s + o.shares, 0n);
  const parts = [...shown.map((o, i) => ({ key: o.account, pct: sharePct(o.shares, total), color: SHARE_COLORS[i] })),
    ...(rest > 0n ? [{ key: "rest", pct: sharePct(rest, total), color: "var(--s5)" }] : [])];
  const desc = parts.length
    ? `Owned by ${sorted.length} member${sorted.length === 1 ? "" : "s"}: ${parts.map((p) => `${p.key === "rest" ? "others" : p.key.slice(0, 6)} ${p.pct}%`).join(", ")}`
    : "No owners yet: shares appear after the first training round";
  return (
    <div>
      <div role="img" aria-label={desc} className="flex w-full overflow-hidden rounded-[3px] bg-line/60" style={{ height }}>
        {parts.length > 0 && (
          <div className="strip-fill flex w-full">
            {parts.map((p) => <span key={p.key} style={{ width: `${p.pct}%`, background: p.color }} className="h-full border-r border-paper last:border-r-0" />)}
          </div>
        )}
      </div>
      {label && <p className="t-small mt-1.5 text-muted">{desc}</p>}
    </div>
  );
}

/** Loads data on mount and when deps change; reload() refetches. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);
  const reload = useCallback(() => run().then((d) => { setData(d); setError(null); }, (e) => setError(e instanceof Error ? e.message : String(e))), [run]);
  useEffect(() => { reload(); }, [reload]);
  return { data, error, reload };
}

/** Status text for a wallet action in progress. */
export const stageText = (s: "wallet" | "chain" | "sign") =>
  s === "wallet" ? "Confirm in your wallet…" : s === "sign" ? "Sign in your wallet…" : "Waiting for the network…";
