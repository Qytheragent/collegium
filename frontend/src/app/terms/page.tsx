import type { Metadata } from "next";
import { Legal } from "@/components/Legal";
import { config } from "@/lib/config";

export const metadata: Metadata = { title: "Terms" };

export default function Terms() {
  return (
    <Legal title="Terms of use">
      <p>{config.name} lets groups train AI models together and earn from them. By using the site you agree to these terms.</p>
      <h2>What the service does</h2>
      <p>A creator starts a model on one niche. Members upload examples, the vault fine-tunes an open base model on them, measures how much each member&apos;s data improved it, and records the result on-chain. People and agents can then ask the model, free or for a price set by its creator.</p>
      <h2>Your wallet is your account</h2>
      <p>You must be old enough to enter a binding agreement where you live, and allowed to use digital assets there. You are responsible for your wallet and every transaction you sign. On-chain transactions cannot be reversed by us.</p>
      <h2>Your data</h2>
      <p>You may only upload data you have the right to share. You keep your rights to it; you give the vault permission to train on it for the model you uploaded it to. It is deleted after the round that uses it.</p>
      <h2>Shares and earnings</h2>
      <p>Shares are given by the vault&apos;s measurement of how much your data improved a model. A score of zero is possible. Earnings depend on people paying to ask the model and are never guaranteed.</p>
      <h2>Fees</h2>
      <p>5% of each paid question goes to the platform. The rest goes to the model&apos;s owners by share. Training is free. You pay your own network fees.</p>
      <h2>Answers</h2>
      <p>Models can be wrong. Answers are not medical, legal or financial advice.</p>
      <h2>The weights stay in the vault</h2>
      <p>Trained weights are kept by the vault to answer questions. Owning a share gives you a part of the earnings, not a copy of the model.</p>
      <h2>Availability</h2>
      <p>Training and answering run on rented GPUs and may be slow or unavailable at times. We may pause, limit or remove models that break the <a href="/acceptable-use">acceptable use policy</a>.</p>
      <h2>Digital assets</h2>
      <p>Prices of digital assets, including ${config.tokenSymbol}, can fall to zero. Nothing on this site is financial advice.</p>
      <h2>Disclaimers and liability</h2>
      <p>The service is provided as is. To the extent the law allows, we are not liable for lost funds, lost earnings or decisions made from a model&apos;s answers.</p>
      <h2>Changes</h2>
      <p>We may update these terms. The version on this page is the one that applies.</p>
      {config.email && <><h2>Contact</h2><p><a href={`mailto:${config.email}`}>{config.email}</a></p></>}
    </Legal>
  );
}
