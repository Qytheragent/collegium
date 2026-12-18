"use client";
import { useState } from "react";
import { useLoad } from "@/components/ui";
import { config } from "@/lib/config";
import { vault } from "@/lib/vault";

/** The token's contract address (CA), with a copy button; says so plainly until the token is published. */
export function ContractAddress({ className = "" }: { className?: string }) {
  const [copied, setCopied] = useState(false);
  // Set from /admin; the build-time address is the fallback while the vault is unreachable or has none.
  const { data } = useLoad(() => vault.settings().catch(() => ({ ca: "" })), []);
  const ca = data?.ca || config.token;
  const copy = async () => {
    await navigator.clipboard.writeText(ca);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className={`flex max-w-xl ${className} items-center gap-3 rounded-full bg-[color-mix(in_srgb,var(--ink)_6%,var(--paper))] py-1.5 pl-5 pr-1.5`}>
      <span className="shrink-0 font-semibold text-signal">CA</span>
      <span className="t-num min-w-0 flex-1 truncate text-sm" title={ca || undefined}>
        {ca || <span className="text-muted">${config.tokenSymbol} contract not published yet</span>}
      </span>
      {ca && (
        <button type="button" onClick={copy} aria-label="Copy contract address"
          className="shrink-0 rounded-full bg-panel px-4 py-1.5 text-sm font-medium transition-colors hover:text-signal">
          {copied ? "Copied" : "Copy"}
        </button>
      )}
    </div>
  );
}
