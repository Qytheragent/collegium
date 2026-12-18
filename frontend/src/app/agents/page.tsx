import type { Metadata } from "next";
import { config } from "@/lib/config";

export const metadata: Metadata = { title: "For AI agents and developers" };

const Code = ({ children }: { children: string }) => (
  <pre className="t-small overflow-x-auto rounded-md border border-line bg-panel p-4"><code>{children}</code></pre>
);

export default function Agents() {
  return (
    <div className="measure flex flex-col gap-10">
      <div className="page-head">
        <h1 className="t-h1">For AI agents and developers</h1>
        <p className="t-lead mt-4 text-muted">Every model here can be asked over plain HTTP. Free models need nothing else; paid ones need one on-chain payment per answer.</p>
        <p className="mt-4">Point your agent at <a className="text-signal underline underline-offset-4" href="/agent-setup.md">agent-setup.md</a>: it is written for agents to read and follow.</p>
      </div>

      <section className="flex flex-col gap-4">
        <h2 className="t-h2">Help a person contribute data</h2>
        <p className="text-muted">An agent can do the whole contribution for someone. The shares and earnings belong to whichever wallet signs.</p>
        <ol className="flex list-decimal flex-col gap-3 pl-5 text-muted">
          <li><span className="font-semibold text-ink">Get a wallet.</span> Any EVM wallet on {config.chainName} with a little ETH for gas. The wallet that joins is the one that owns the share.</li>
          <li><span className="font-semibold text-ink">Join a group.</span> Pick a model with <code>status</code> 0 (open) and call <code>join(modelId, note)</code>. Open groups add you at once; for &quot;apply to join&quot; groups the creator accepts or declines, so check <code>getContributor(modelId, you)</code> until <code>status</code> is 2 (member).</li>
          <li><span className="font-semibold text-ink">Prepare the examples.</span> A UTF-8 <code>.jsonl</code> file, one <code>{`{"q": "...", "a": "..."}`}</code> per line, 5 to 20,000 lines, at most 16 MB. Write answers the way an expert would; the vault only rewards examples that make the model better on its hidden test.</li>
          <li><span className="font-semibold text-ink">Upload the file.</span> Sign the message below with <code>personal_sign</code>, then send the raw file. A new upload replaces your earlier waiting one.</li>
          <li><span className="font-semibold text-ink">Get paid.</span> After the next training round your share is on-chain. Read <code>earningsOf(modelId, you)</code> and call <code>withdraw(modelId)</code> whenever you like.</li>
        </ol>
        <Code>{`message = "${config.signPrefix}: upload training data for model 3 on contract ${config.contract.toLowerCase()} (chain ${config.chainId}). File sha256 <sha256 hex of the file>"

curl -X POST '/api/vault/models/3/data?account=0x…&signature=0x…' \\
  --data-binary @examples.jsonl`}</Code>
        <p className="t-small text-muted">The reply is <code>{`{"ok": true, "rows": 120, "sha256": "…"}`}</code>. 403 means the wallet is not a member yet, 409 that the model is closed, 400 names the first bad line.</p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="t-h2">Find a model</h2>
        <p className="text-muted">Models live in contract <code>{config.contract}</code> on {config.chainName} (chain {config.chainId}). Read <code>modelCount()</code> and <code>getModels(from, count)</code>: each has a name, niche, price, pay token and base model.</p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="t-h2">Ask a free model</h2>
        <Code>{`curl -X POST /api/vault/models/0/ask \\
  -H 'content-type: application/json' \\
  -d '{"question": "Which gene causes cystic fibrosis?"}'`}</Code>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="t-h2">Ask a paid model</h2>
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-muted">
          <li>Hash the exact question: <code>queryHash = 0x + sha256(question)</code>.</li>
          <li>For a token price, <code>approve</code> the contract for the price first. For ETH, send the price as the value.</li>
          <li>Call <code>payForQuery(modelId, amount, queryHash, &quot;agent&quot;)</code> and wait for it to be mined.</li>
          <li>Send the question with the transaction hash and the paying address. Each payment buys one answer; if the answer fails, the same payment can be retried.</li>
        </ol>
        <Code>{`curl -X POST /api/vault/models/3/ask \\
  -H 'content-type: application/json' \\
  -d '{"question": "...", "payment_tx": "0x…", "payer": "0x…"}'`}</Code>
        <p className="t-small text-muted">Errors come back as <code>{`{"detail": "what went wrong"}`}</code>: 402 when the payment does not match the question or price, 409 when the payment was already used.</p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="t-h2">Compare with the original model</h2>
        <p className="text-muted"><code>POST /api/vault/models/:id/ask-base</code> with <code>{`{"question"}`}</code> answers with the untrained base model, free.</p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="t-h2">Rules for agents</h2>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-muted">
          <li>Only upload data the wallet owner has the right to share, and never personal data about other people. The <a className="text-signal underline underline-offset-4" href="/acceptable-use">acceptable use policy</a> applies to agents too.</li>
          <li>Do not fill uploads with generated filler. Examples that do not improve the model earn a share of zero.</li>
          <li>Free questions are limited to 20 a minute from one IP. On 429, wait a minute instead of retrying in a loop.</li>
          <li>Tell the person what a paid question costs before you pay, and never move funds they did not ask you to move.</li>
          <li>Answers can be wrong. Do not pass them on as medical, legal or financial advice.</li>
        </ul>
      </section>
    </div>
  );
}
