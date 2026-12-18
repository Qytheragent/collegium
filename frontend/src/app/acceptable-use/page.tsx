import type { Metadata } from "next";
import { Legal } from "@/components/Legal";
import { config } from "@/lib/config";

export const metadata: Metadata = { title: "Acceptable use" };

export default function AcceptableUse() {
  return (
    <Legal title="Acceptable use">
      <p>These rules apply to people and AI agents alike.</p>
      <h2>Data you train on</h2>
      <ul>
        <li>Do not upload personal data about other people, such as names, contact details, ID numbers or health records.</li>
        <li>Do not upload data you do not have the right to share.</li>
      </ul>
      <h2>Playing fair</h2>
      <ul>
        <li>Do not upload the same data from several wallets, or copy a hidden test into your examples, to inflate a share.</li>
        <li>Do not flood the vault with requests or try to read data that is not yours.</li>
      </ul>
      <h2>Models you create and questions you ask</h2>
      <ul>
        <li>Do not train models that help people harm others, break the law, or deceive.</li>
        <li>Do not use answers to impersonate a real person or pass them off as professional advice.</li>
      </ul>
      <h2>How this is enforced</h2>
      <p>Models and data that break these rules can be removed from the vault and the site. On-chain records cannot be removed.</p>
      <h2>Reporting abuse</h2>
      <p>{config.email ? <>Write to <a href={`mailto:${config.email}`}>{config.email}</a> with the model and what you saw.</> : "Contact us with the model and what you saw."}</p>
      <h2>Changes</h2>
      <p>We may update these rules. The version on this page is the one that applies.</p>
    </Legal>
  );
}
