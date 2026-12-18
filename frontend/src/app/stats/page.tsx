"use client";
import Link from "next/link";
import { useEffect } from "react";
import { erc20Abi } from "viem";
import { Notice, useLoad } from "@/components/ui";
import { abi } from "@/lib/abi";
import { pub, readModels, readPlatformFees, tokenInfo } from "@/lib/chain";
import { DEAD, config } from "@/lib/config";
import { formatUnits, shortAddr } from "@/lib/core";

async function load() {
  const models = await readModels();
  const payTokens = [...new Set(models.map((m) => m.payToken.toLowerCase()))] as `0x${string}`[];
  // shortcut: withdrawn fees are summed from events since block 0; start from the deploy block on a long chain.
  const withdrawn = await pub.getContractEvents({ address: config.contract, abi, eventName: "PlatformFeesWithdrawn", fromBlock: 0n }).catch(() => []);
  const money = await Promise.all(payTokens.map(async (t) => {
    const revenue = models.filter((m) => m.payToken.toLowerCase() === t).reduce((s, m) => s + m.totalRevenue, 0n);
    return {
      token: await tokenInfo(t), toOwners: revenue - (revenue * 500n) / 10000n, fee: (revenue * 500n) / 10000n,
      waiting: await readPlatformFees(t),
      withdrawn: withdrawn.filter((e) => e.args.token?.toLowerCase() === t).reduce((s, e) => s + (e.args.amount ?? 0n), 0n),
    };
  }));
  let supply: { burned: bigint; total: bigint; decimals: number } | null = null;
  if (config.token) {
    const [burned, total, decimals] = await Promise.all([
      pub.readContract({ address: config.token, abi: erc20Abi, functionName: "balanceOf", args: [DEAD] }),
      pub.readContract({ address: config.token, abi: erc20Abi, functionName: "totalSupply" }),
      pub.readContract({ address: config.token, abi: erc20Abi, functionName: "decimals" }),
    ]).catch(() => [0n, 0n, 18] as const);
    supply = { burned, total, decimals };
  }
  const tokens = Object.fromEntries(await Promise.all(payTokens.map(async (t) => [t, await tokenInfo(t)] as const)));
  return { models, money, supply, tokens };
}

export default function StatsPage() {
  const { data, error, reload } = useLoad(load, []);
  useEffect(() => { const t = setInterval(reload, 60_000); return () => clearInterval(t); }, [reload]);
  const sum = (f: (m: NonNullable<typeof data>["models"][number]) => number | bigint) => (data?.models ?? []).reduce((s, m) => s + Number(f(m)), 0);
  return (
    <div className="flex flex-col gap-12">
      <div className="page-head">
        <h1 className="t-h1">Stats</h1>
        <p className="t-lead mt-4 text-muted">Everything on this page is read live from the chain and refreshed every minute. Nothing is typed in by hand.</p>
      </div>
      {error && <Notice tone="error">Could not read the chain: {error}</Notice>}
      {!data && !error && <p className="text-muted">Reading the chain…</p>}
      {data && (
        <>
          <dl className="flush-grid grid grid-cols-2 md:grid-cols-4">
            {[["Models", data.models.length, ""], ["Members", sum((m) => m.members), "people whose data trains a model"],
              ["Training rounds", sum((m) => m.rounds), "each one recorded on-chain"], ["Paid questions", sum((m) => m.queries), "free answers are not counted"]].map(([k, v, d]) => (
              <div key={k as string} className="bg-panel p-6">
                <dt className="t-small text-muted">{k}</dt><dd className="t-h1 t-num mt-1 text-signal">{v.toLocaleString()}</dd>
                {d && <dd className="t-small text-muted">{d}</dd>}
              </div>
            ))}
          </dl>

          <section className="flex flex-col gap-4">
            <h2 className="t-h2">Revenue</h2>
            <p className="measure text-muted">Every paid question is split on-chain: 95% to the model&apos;s owners, 5% to the platform.</p>
            {data.money.length === 0 && <p className="text-muted">No paid models yet.</p>}
            <div className="card overflow-x-auto px-5"><table className="w-full text-left">
              <thead className="t-small text-muted"><tr><th className="py-2 font-normal">Token</th><th className="py-2 font-normal">Paid to owners</th><th className="py-2 font-normal">Platform share</th><th className="py-2 font-normal">Withdrawn by the platform</th><th className="py-2 font-normal">Still in the contract</th></tr></thead>
              <tbody>
                {data.money.map((r) => (
                  <tr key={r.token.symbol} className="t-num border-t border-line">
                    <td className="py-2.5 font-semibold">{r.token.symbol}</td>
                    <td className="py-2.5">{formatUnits(r.toOwners, r.token.decimals)}</td><td className="py-2.5">{formatUnits(r.fee, r.token.decimals)}</td>
                    <td className="py-2.5">{formatUnits(r.withdrawn, r.token.decimals)}</td><td className="py-2.5">{formatUnits(r.waiting, r.token.decimals)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </section>

          {data.supply && (
            <section className="flex flex-col gap-4">
              <h2 className="t-h2">${config.tokenSymbol} supply</h2>
              <dl className="grid gap-8 md:grid-cols-2">
                <div><dt className="t-small text-muted">Burned</dt><dd className="t-h2 t-num">{formatUnits(data.supply.burned, data.supply.decimals, 0)}</dd>
                  <dd className="t-small text-muted">{data.supply.total > 0n ? (Number((data.supply.burned * 1_000_000n) / data.supply.total) / 10_000).toFixed(4) : 0}% of the supply, sent to {shortAddr(DEAD)} for good</dd></div>
                <div><dt className="t-small text-muted">Total supply</dt><dd className="t-h2 t-num">{formatUnits(data.supply.total, data.supply.decimals, 0)}</dd>
                  <dd className="t-small text-muted">Contract {shortAddr(config.token)}</dd></div>
              </dl>
            </section>
          )}

          <section className="flex flex-col gap-4">
            <h2 className="t-h2">Models</h2>
            <div className="card overflow-x-auto px-5">
              <table className="w-full min-w-[40rem] text-left">
                <thead className="t-small text-muted"><tr>{["Model", "Niche", "Members", "Rounds", "Test error (lower is better)", "Paid questions", "Price"].map((h) => <th key={h} className="py-2 font-normal">{h}</th>)}</tr></thead>
                <tbody>
                  {data.models.map((m) => (
                    <tr key={m.id} className="t-num border-t border-line">
                      <td className="py-2.5"><Link href={`/models/${m.id}`} className="font-semibold hover:text-signal">{m.name}</Link></td>
                      <td className="py-2.5">{m.domain}</td><td className="py-2.5">{m.members}</td><td className="py-2.5">{m.rounds}</td>
                      <td className="py-2.5">{m.rounds ? `${(m.baseEvalMilli / 1000).toFixed(2)} to ${(m.evalMilli / 1000).toFixed(2)}` : "Not trained yet"}</td>
                      <td className="py-2.5">{m.queries.toString()}</td>
                      <td className="py-2.5">{m.free ? "Free" : `${formatUnits(m.queryPrice, data.tokens[m.payToken.toLowerCase()].decimals)} ${data.tokens[m.payToken.toLowerCase()].symbol}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <p className="t-small text-muted">Contract <span className="t-num">{config.contract}</span> on {config.chainName}.</p>
        </>
      )}
    </div>
  );
}
