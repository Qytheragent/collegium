"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { readOwners, tokenInfo, type Model } from "@/lib/chain";
import { betterBy, formatUnits } from "@/lib/core";
import { OwnershipStrip } from "./ui";

export function joinLabel(m: Model) {
  if (!m.open) return "Closed";
  return m.approval ? "Apply to join" : "Anyone can join";
}

export function Price({ m }: { m: Model }) {
  const [t, setT] = useState<{ symbol: string; decimals: number }>();
  useEffect(() => { if (!m.free) tokenInfo(m.payToken).then(setT); }, [m]);
  if (m.free) return <>Free</>;
  return t ? <span className="t-num">{formatUnits(m.queryPrice, t.decimals)} {t.symbol}</span> : <>…</>;
}

export function ModelCard({ m }: { m: Model }) {
  const [owners, setOwners] = useState<{ account: string; shares: bigint }[]>([]);
  useEffect(() => { if (m.totalShares > 0n) readOwners(m.id).then(setOwners).catch(() => {}); }, [m]);
  const better = betterBy(m.rounds, m.baseEvalMilli, m.evalMilli);
  return (
    <Link href={`/models/${m.id}`} className="card group flex flex-col p-3 transition-colors hover:bg-[color-mix(in_srgb,var(--signal)_5%,var(--panel))]">
      <div className="relative flex h-44 flex-col justify-end overflow-hidden rounded-[6px] bg-paper p-4">
        <p className="mb-3 bg-paper/0">
          {better === null
            ? <span className="font-serif text-3xl text-muted">Not trained yet</span>
            : <><span className="font-serif text-5xl text-signal">{better}%</span><span className="t-small block text-muted">better than the open model it started from</span></>}
        </p>
        <OwnershipStrip owners={owners} total={m.totalShares} height={12} label={false} />
      </div>
      <div className="flex flex-1 flex-col px-3 pb-2 pt-5">
        <h3 className="t-h2 group-hover:text-signal">{m.name}</h3>
        <p className="mt-2 line-clamp-2 text-muted">{m.description}</p>
        <p className="t-small mt-3 text-muted">{m.members} member{m.members === 1 ? "" : "s"}, {m.rounds} round{m.rounds === 1 ? "" : "s"}, {m.queries.toString()} paid answer{m.queries === 1n ? "" : "s"}</p>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-5">
          <span className="flex flex-wrap gap-2"><span className="chip capitalize">{m.domain}</span><span className="chip">{joinLabel(m)}</span></span>
          <span className="chip"><Price m={m} /></span>
        </div>
      </div>
    </Link>
  );
}
