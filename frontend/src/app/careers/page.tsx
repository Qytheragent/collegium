"use client";
import { useState } from "react";
import { Button, Notice } from "@/components/ui";

const TEAMS: [string, [string, string][]][] = [
  ["Engineering", [
    ["Machine learning engineer", "Fine-tuning small open models on niche data, and the hidden-test scoring that decides who owns what."],
    ["Smart contract engineer", "The contract that records groups, shares, payments and withdrawals. Security first."],
    ["Full-stack engineer", "The site and the vault API: joining, uploading, asking and paying, end to end."],
  ]],
  ["Infrastructure", [
    ["GPU and infrastructure engineer", "Renting, running and paying for the GPUs that train and serve every model."],
  ]],
  ["Growth", [
    ["Community lead", "Finding the groups who know a niche well and helping them start their first model."],
  ]],
  ["Design and data", [
    ["Product designer", "Making on-chain ownership feel as plain as filling in a form."],
    ["Data quality lead", "Helping groups write examples that actually make their model better."],
  ]],
];
const ROLES = TEAMS.flatMap(([, roles]) => roles.map(([r]) => r));

export default function Careers() {
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/careers", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(e.currentTarget))),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? data.detail ?? "Your application was not sent. Try again in a minute.");
      setSent(true);
    } catch (err) {
      setError(err instanceof Error && err.message !== "Failed to fetch" ? err.message : "Your application was not sent. Try again in a minute.");
    } finally { setBusy(false); }
  };

  return (
    <div>
    <div className="grid gap-14 lg:grid-cols-[1fr_1.3fr]">
      <div className="measure">
        <h1 className="t-h1">Careers</h1>
        <p className="t-lead mt-4 text-muted">A small team building AI that the people who teach it own. We work remotely and hire for judgement over titles.</p>
        {TEAMS.map(([team, roles]) => (
          <section key={team} className="mt-8">
            <h2 className="t-small mb-2 font-medium uppercase tracking-wide text-muted">{team}</h2>
            <ul className="flex flex-col gap-2">{roles.map(([r, d]) => (
              <li key={r} className="card px-5 py-4"><h3 className="font-semibold">{r}</h3><p className="t-small mt-1 text-muted">{d}</p></li>
            ))}</ul>
          </section>
        ))}
      </div>
      {sent ? <Notice tone="ok">Thanks. We read every application and reply within two weeks.</Notice> : (
        <form onSubmit={submit} className="card flex flex-col gap-5 p-6 md:p-8">
          <label className="flex flex-col gap-1.5"><span className="font-semibold">Role</span>
            <select name="role" className="field" required defaultValue="">
              <option value="" disabled>Choose a role</option>
              {ROLES.map((r) => <option key={r}>{r}</option>)}
              <option>Something else</option>
            </select></label>
          <div className="grid gap-5 md:grid-cols-2">
            <label className="flex flex-col gap-1.5"><span className="font-semibold">Name</span><input name="name" className="field" required maxLength={120} autoComplete="name" /></label>
            <label className="flex flex-col gap-1.5"><span className="font-semibold">Email</span><input name="email" type="email" className="field" required maxLength={200} autoComplete="email" /></label>
            <label className="flex flex-col gap-1.5"><span className="font-semibold">Where you are</span><input name="location" className="field" maxLength={120} placeholder="City or time zone" /></label>
            <label className="flex flex-col gap-1.5"><span className="font-semibold">Available</span>
              <select name="availability" className="field" defaultValue="Full time"><option>Full time</option><option>Part time</option><option>Contract</option></select></label>
          </div>
          <label className="flex flex-col gap-1.5"><span className="font-semibold">Links</span><input name="links" className="field" maxLength={1000} placeholder="GitHub, portfolio, anything you made" /></label>
          <label className="flex flex-col gap-1.5"><span className="font-semibold">About you</span>
            <textarea name="about" className="field min-h-36" required maxLength={5000} placeholder="Something you built that you are proud of, and why this work." /></label>
          {/* Left empty by people; bots fill it in. */}
          <input name="website" tabIndex={-1} autoComplete="off" aria-hidden className="absolute -left-[9999px] h-0 w-0 opacity-0" />
          <div className="flex items-center gap-4"><Button type="submit" disabled={busy}>{busy ? "Sending…" : "Send application"}</Button></div>
          {error && <Notice tone="error">{error}</Notice>}
        </form>
      )}
    </div>
    </div>
  );
}
