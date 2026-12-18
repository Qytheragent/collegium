import type { Metadata } from "next";
import { Legal } from "@/components/Legal";
import { config } from "@/lib/config";

export const metadata: Metadata = { title: "Privacy" };

export default function Privacy() {
  return (
    <Legal title="Privacy">
      <h2>The short version</h2>
      <p>There are no accounts, no ads and no tracking. What you do on-chain is public. What you upload is sealed and deleted after training.</p>
      <h2>What is public</h2>
      <p>Your wallet address, the models you join, notes you write when applying, your shares, payments and withdrawals are on a public blockchain.</p>
      <h2>Training data</h2>
      <p>Uploads are encrypted when they reach the vault and only decrypted inside training. Nobody else, the model&apos;s creator included, can read them. They are deleted after the round that uses them, or when you delete them.</p>
      <h2>Hidden test sets</h2>
      <p>A creator&apos;s test set is sealed in their browser to the vault&apos;s key before it is sent, so only the vault can read it. It is used to score rounds and is never shown to members.</p>
      <h2>Questions</h2>
      <p>Payments carry only a fingerprint of your question. The question itself is sent to the vault to be answered and is not stored.</p>
      <h2>What our servers keep</h2>
      <p>Waiting uploads (encrypted), training job records, the settings shown on the site, and careers applications. IP addresses are held in memory for a minute to limit abuse; careers applications also keep the IP they came from.</p>
      <h2>Careers applications</h2>
      <p>What you send in the careers form is kept only to review your application.</p>
      <h2>Service providers</h2>
      <p>Training and answering run on rented GPU servers, and base models are downloaded from Hugging Face. Your wallet and the blockchain&apos;s RPC provider see the transactions you send.</p>
      <h2>No tracking</h2>
      <p>The site uses no advertising or tracking cookies. Your theme and last wallet choice are kept in your browser.</p>
      <h2>Your rights</h2>
      <p>You can delete a waiting upload at any time from the model page. On-chain records cannot be changed or deleted by anyone.</p>
      {config.email && <><h2>Contact</h2><p><a href={`mailto:${config.email}`}>{config.email}</a></p></>}
      <h2>Changes</h2>
      <p>We may update this policy. The version on this page is the one that applies.</p>
    </Legal>
  );
}
