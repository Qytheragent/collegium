"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ModelCard } from "@/components/ModelCard";
import { Notice, useLoad } from "@/components/ui";
import { readModels } from "@/lib/chain";

const FILTERS = [
  ["all", "All models"], ["join", "Groups you can join"], ["free", "Free to ask"],
] as const;

export default function ModelsPage() {
  const { data, error } = useLoad(readModels, []);
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  // "Join a group" on the home page links here with ?filter=join.
  useEffect(() => { const f = new URLSearchParams(location.search).get("filter"); if (FILTERS.some(([k]) => k === f)) setFilter(f as typeof filter); }, []);
  const shown = (data ?? []).filter((m) => filter === "all" || (filter === "join" ? m.open : m.free)).reverse();
  return (
    <div className="flex flex-col gap-8">
      <div className="page-head">
        <h1 className="t-h1">Models</h1>
        <p className="t-lead mt-4 text-muted">Each model is trained on what one group knows, and owned by the members whose data made it better. They are paid every time it answers.</p>
      </div>
      <div role="tablist" aria-label="Filter models" className="flex flex-wrap gap-2">
        {FILTERS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}
            className={`rounded-full px-4 py-1.5 t-small ${filter === k ? "bg-signal text-signal-ink" : "bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] text-ink hover:text-signal"}`}>{label}</button>
        ))}
      </div>
      {error && <Notice tone="error">Could not read the models from the chain: {error}</Notice>}
      {!data && !error && <p className="text-muted">Reading models from the chain…</p>}
      {data && shown.length === 0 && (
        <p className="text-muted">No models here yet. <Link href="/create" className="text-signal underline underline-offset-4">Create the first one</Link>.</p>
      )}
      <div className="grid gap-5 empty:hidden md:grid-cols-2 lg:grid-cols-3">
        {shown.map((m) => <ModelCard key={m.id} m={m} />)}
      </div>
    </div>
  );
}
