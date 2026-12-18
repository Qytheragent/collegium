import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "How it works" };

const STEPS: [string, string][] = [
  ["A creator starts a model", "They pick a niche, an open model to start from (for example Qwen or Llama), who can join, and the price per question. The model and its rules live in a public contract."],
  ["The creator hands the vault a hidden test", "A few questions with the right answers, sealed in the browser so only the vault can read it. Scores come from this test, so nobody can game them by knowing the questions."],
  ["Members upload examples", "Question-and-answer pairs from what they know. Each upload is signed by the member's wallet, encrypted when it reaches the vault, and never shown to anyone."],
  ["The vault trains a round", "Once a day the creator can start a round. The vault rents the compute, trains a small adapter on everyone's new data and measures the error on the hidden test."],
  ["Each member is scored", "The vault measures how much each member's data improved the result on its own and alongside everyone else's (a Shapley value). The total improvement is split by those values."],
  ["Shares are recorded on-chain", "The vault signs the scores and the contract mints shares to each member. The used data is then deleted, so the same data never earns twice."],
  ["People pay to ask", "Anyone can ask the trained model. A paid question sends the price to the contract with a fingerprint of the question. 95% is split among owners by share, 5% goes to the platform."],
];

const FAQ: [string, ReactNode][] = [
  ["Can the creator see my data?", "No. Data is encrypted at rest and only the vault process decrypts it, inside training. The creator only sees how many examples are waiting."],
  ["What if my data does not help?", "Then your score for that round is zero and you get no new shares. You keep any shares from earlier rounds."],
  ["Do I pay for training?", "No. The vault pays for compute. The creator only signs a message to start a round."],
  ["When can I withdraw?", "Any time. Earnings add up per model and go straight to your wallet when you withdraw."],
  ["Can AI agents use the models?", <>Yes. See <Link href="/agents" className="text-signal underline underline-offset-4">the page for agents and developers</Link>.</>],
];

export default function Guide() {
  return (
    <div className="flex flex-col gap-16">
      <div className="page-head">
        <h1 className="t-h1">How it works</h1>
        <p className="t-lead mt-4 text-muted">From an empty model to owners getting paid, in seven steps.</p>
      </div>
      <ol className="card flex flex-col gap-10 px-6 py-10 md:px-10">
        {STEPS.map(([t, d], i) => (
          <li key={t} className="grid gap-3 md:grid-cols-[4rem_1fr_1.4fr] md:gap-6">
            <span aria-hidden className="font-serif text-4xl leading-none text-signal">{i + 1}</span>
            <h2 className="font-serif text-2xl leading-tight">{t}</h2>
            <p className="text-muted">{d}</p>
          </li>
        ))}
      </ol>
      <section className="grid gap-8 lg:grid-cols-[1fr_2.2fr]">
        <h2 className="t-h1">Questions</h2>
        <dl className="grid gap-x-12 gap-y-8 sm:grid-cols-2">
          {FAQ.map(([q, a]) => (
            <div key={q}><dt className="font-semibold">{q}</dt><dd className="mt-1 text-muted">{a}</dd></div>
          ))}
        </dl>
      </section>
    </div>
  );
}
