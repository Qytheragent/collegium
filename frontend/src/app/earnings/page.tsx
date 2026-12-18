"use client";
import Link from "next/link";
import { useState } from "react";
import { Amount, Button, Notice, OwnershipStrip, stageText, useLoad } from "@/components/ui";
import { explain, readContributor, readEarnings, readModels, tokenInfo } from "@/lib/chain";
import { sharePct } from "@/lib/core";
import { useWallet } from "@/lib/wallet";

export default function EarningsPage() {
  const w = useWallet();
  const { data: rows, error, reload } = useLoad(async () => {
    if (!w.address) return null;
    const models = await readModels();
    const all = await Promise.all(models.map(async (m) => {
      const [c, earned, token] = await Promise.all([readContributor(m.id, w.address!), readEarnings(m.id, w.address!), tokenInfo(m.payToken)]);
      return { m, c, earned, token, creator: m.creator.toLowerCase() === w.address!.toLowerCase() };
    }));
    return all.filter((r) => r.c.status === "Member" || r.earned > 0n || r.creator);
  }, [w.address]);
  const [busy, setBusy] = useState<{ id: number; text: string } | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const withdraw = async (id: number) => {
    setNote(null);
    try {
      await w.write({ functionName: "withdraw", args: [BigInt(id)] }, (s) => setBusy({ id, text: stageText(s) }));
      setNote({ tone: "ok", text: "Withdrawn to your wallet." });
      reload();
    } catch (e) { setNote({ tone: "error", text: explain(e) }); } finally { setBusy(null); }
  };

  return (
    <div className="flex flex-col gap-8">
      <div className="page-head">
        <h1 className="t-h1">Earnings</h1>
        <p className="t-lead mt-4 text-muted">What the models you helped train have earned you. Withdraw any time; it goes straight to your wallet.</p>
      </div>
      {!w.address && <div><Button onClick={() => w.setChoosing(true)}>Connect wallet to see your earnings</Button></div>}
      {error && <Notice tone="error">Could not read your earnings: {error}</Notice>}
      {w.address && !rows && !error && <p className="text-muted">Reading every model you are part of…</p>}
      {rows?.length === 0 && <p className="text-muted">This wallet is not in any group yet. <Link href="/models" className="text-signal underline underline-offset-4">Find a group to join</Link>.</p>}
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {rows && rows.length > 0 && (
        <ul className="card flex flex-col px-6">
          {rows.map(({ m, c, earned, token, creator }) => (
            <li key={m.id} className="mt-3 grid items-center gap-4 rounded-[6px] bg-paper px-5 py-5 first:mt-0 md:grid-cols-[1.4fr_1fr_auto]">
              <div>
                <Link href={`/models/${m.id}`} className="t-h2 hover:text-signal">{m.name}</Link>
                <p className="t-small text-muted">{creator ? "You created this model. " : ""}{c.shares > 0n ? `You own ${sharePct(c.shares, m.totalShares)}%.` : "No shares yet."}</p>
                <div className="mt-2 max-w-sm"><OwnershipStrip owners={[{ account: "you", shares: c.shares }, { account: "others", shares: m.totalShares - c.shares }]} total={m.totalShares} height={6} label={false} /></div>
              </div>
              <p className="t-h2"><Amount v={earned} token={token} /></p>
              <div className="flex items-center gap-3">
                {busy?.id === m.id && <span className="t-small text-muted">{busy.text}</span>}
                <Button quiet disabled={earned === 0n || !!busy} onClick={() => withdraw(m.id)}>Withdraw</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
