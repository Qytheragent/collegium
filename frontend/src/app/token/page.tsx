import type { Metadata } from "next";
import Link from "next/link";
import { ContractAddress } from "@/components/ContractAddress";
import { config } from "@/lib/config";

export const metadata: Metadata = { title: `$${config.tokenSymbol} token` };

export default function Token() {
  return (
    <div className="measure flex flex-col gap-8">
      <div className="page-head">
        <h1 className="t-h1">${config.tokenSymbol}</h1>
        <p className="t-lead mt-4 text-muted">The community token of {config.name}. Using the models never needs it: questions are paid in dollars or ETH.</p>
      </div>
      <dl className="grid gap-5">
        <div><dt className="t-small mb-2 text-muted">Contract address (CA)</dt><dd><ContractAddress /></dd></div>
        <div><dt className="t-small text-muted">Supply and burns</dt><dd>Read live on the <Link href="/stats" className="text-signal underline underline-offset-4">stats page</Link>.</dd></div>
      </dl>
      <section className="prose-plain">
        <h2>Training</h2>
        <p>Creating and training a model is free and never needs ${config.tokenSymbol}. Asking a model is paid in dollars or ETH, or free if its creator chose so.</p>
        <h2>What it is not</h2>
        <p>It is not a share in any model and it does not pay you from model revenue. Model ownership comes only from training rounds, and earnings go to owners in the model&apos;s own pay token.</p>
        <p>Nothing on this page is financial advice. Only buy what you can afford to lose, and check the contract address yourself before you trade.</p>
      </section>
    </div>
  );
}
