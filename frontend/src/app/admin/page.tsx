"use client";
import { useState } from "react";
import { Button, Notice } from "@/components/ui";
import { vault } from "@/lib/vault";

/** Admin: change the contract address (CA) shown in the home page hero. The vault API checks the password. */
export default function Admin() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setResult(null);
    try {
      const { ca } = await vault.setCa(String(f.get("password")), String(f.get("ca")));
      setResult({ ok: true, text: ca ? `Saved. The home page now shows ${ca}.` : "Cleared. The home page shows no CA." });
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally { setBusy(false); }
  };

  return (
    <div className="measure">
      <div className="page-head">
        <h1 className="t-h1">Admin</h1>
        <p className="t-lead mt-4 text-muted">Change the contract address shown in the home page hero.</p>
      </div>
      <form onSubmit={submit} className="card mt-10 flex flex-col gap-5 p-6 md:p-8">
        <label className="flex flex-col gap-1.5"><span className="font-semibold">Contract address (CA)</span>
          <input name="ca" className="field t-num" placeholder="0x…" maxLength={42} spellCheck={false} autoComplete="off" aria-describedby="ca-hint" />
          <span id="ca-hint" className="t-small text-muted">0x followed by 40 characters. Leave empty to hide it.</span></label>
        <label className="flex flex-col gap-1.5"><span className="font-semibold">Password</span>
          <input name="password" type="password" className="field" required autoComplete="current-password" /></label>
        <div><Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</Button></div>
        {result && <Notice tone={result.ok ? "ok" : "error"}>{result.text}</Notice>}
      </form>
    </div>
  );
}
