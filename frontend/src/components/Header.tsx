"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { config } from "@/lib/config";
import { shortAddr } from "@/lib/core";
import { explain } from "@/lib/chain";
import { useWallet } from "@/lib/wallet";
import { Button, Notice } from "./ui";

const NAV = [
  ["/models", "Models"], ["/create", "Create"], ["/guide", "How it works"], ["/earnings", "Earnings"], ["/stats", "Stats"], ["/token", "Tokenomics"],
] as const;

export function Header() {
  const [menu, setMenu] = useState(false);
  return (
    <header className="relative z-10 bg-paper">
      <div className="gutter flex items-center gap-3 py-3.5 sm:gap-6">
        <Link href="/" className="flex shrink-0 items-center gap-2 whitespace-nowrap text-base font-semibold tracking-tight text-signal sm:gap-2.5 sm:text-[1.15rem]">
          <Mark /> {config.name}
        </Link>
        <nav aria-label="Main" className="hidden flex-1 justify-center gap-7 lg:flex">
          <Suspense fallback={<NavLinks path="" />}><CurrentNav /></Suspense>
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
          {config.social && (
            <a href={config.social} target="_blank" rel="noreferrer" aria-label={`${config.name} on X`} className="hidden rounded-full p-2.5 hover:text-signal sm:inline-flex">
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden><path fill="currentColor" d="M18.9 1.2h3.7l-8 9.2L24 22.8h-7.4l-5.8-7.6-6.6 7.6H.5L9 13 0 1.2h7.6l5.2 6.9 6.1-6.9Zm-1.3 19.4h2L6.5 3.3H4.3l13.3 17.3Z" /></svg>
            </a>
          )}
          <span className="hidden sm:inline-flex"><ThemeToggle /></span>
          <WalletButton />
          <button className="rounded-full bg-[color-mix(in_srgb,var(--ink)_6%,var(--paper))] px-2.5 py-2.5 lg:hidden" aria-expanded={menu} aria-controls="mobile-nav" onClick={() => setMenu(!menu)}>
            <span className="sr-only">Menu</span>
            <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden><path d="M0 1h18M0 7h18M0 13h18" stroke="currentColor" strokeWidth="1.6" /></svg>
          </button>
        </div>
      </div>
      {menu && (
        <nav id="mobile-nav" aria-label="Main" className="gutter flex flex-col gap-1 py-3 lg:hidden">
          {NAV.map(([href, label]) => <Link key={href} href={href} className="py-1.5" onClick={() => setMenu(false)}>{label}</Link>)}
          {config.social && <a href={config.social} target="_blank" rel="noreferrer" className="py-1.5">Follow us on X</a>}
          <span className="flex items-center gap-3 py-1.5 sm:hidden">Theme <ThemeToggle /></span>
        </nav>
      )}
      <WalletPicker />
    </header>
  );
}

// The current path is only known at request time, so the active link streams in behind Suspense.
function CurrentNav() {
  return <NavLinks path={usePathname()} />;
}
function NavLinks({ path }: { path: string }) {
  return NAV.map(([href, label]) => {
    const on = !!path && path.startsWith(href);
    return (
      <Link key={href} href={href} aria-current={on ? "page" : undefined}
        className={`text-[0.95rem] hover:text-signal ${on ? "text-signal" : "text-ink"}`}>{label}</Link>
    );
  });
}

/** Logo: the laurel wreath (logos/collegium/mark-laurel.svg), drawn as a mask so it takes the text colour in either theme. */
export function Mark() {
  return (
    <span aria-hidden className="inline-block h-8 w-8 shrink-0 bg-current"
      style={{ mask: "url(/logo.svg) center / contain no-repeat", WebkitMask: "url(/logo.svg) center / contain no-repeat" }} />
  );
}

function ThemeToggle() {
  const [dark, setDark] = useState<boolean | null>(null);
  useEffect(() => setDark(document.documentElement.dataset.theme === "dark"), []);
  const flip = () => {
    const next = !dark;
    document.documentElement.dataset.theme = next ? "dark" : "light";
    try { localStorage.setItem("collegium_theme", next ? "dark" : "light"); } catch {}
    setDark(next);
  };
  return (
    <button onClick={flip} className="rounded-full p-2.5 text-muted transition-colors hover:text-signal" aria-label={dark ? "Use light theme" : "Use dark theme"}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M8 1.5a6.5 6.5 0 0 1 0 13z" fill="currentColor" /></svg>
    </button>
  );
}

function WalletButton() {
  const w = useWallet();
  if (!w.address) return <Button className="whitespace-nowrap px-3 sm:px-4" onClick={() => w.setChoosing(true)}>Connect<span className="hidden sm:inline">&nbsp;wallet</span></Button>;
  return (
    <Button quiet className="whitespace-nowrap px-3 sm:px-4" onClick={() => w.disconnect()} title="Disconnect this wallet">
      <span className="t-num">{shortAddr(w.address)}</span>
    </Button>
  );
}

function WalletPicker() {
  const w = useWallet();
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const handingOff = useRef(false); // closed only to make room for the WalletConnect QR code, not dismissed
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (w.choosing && !d.open) { setError(null); d.showModal(); }
    if (!w.choosing && d.open) d.close();
  }, [w.choosing]);
  const pick = async (id: string) => {
    setBusy(id); setError(null);
    // A modal dialog makes the rest of the page inert, including the WalletConnect QR code, so step aside for it.
    const wc = w.options.find((o) => o.id === id)?.wc;
    if (wc) { handingOff.current = true; ref.current?.close(); }
    try { await w.connect(id); } catch (e) {
      setError(explain(e));
      if (wc && w.choosing) ref.current?.showModal();
    } finally { setBusy(null); handingOff.current = false; }
  };
  return (
    <dialog ref={ref} onClose={() => { if (!handingOff.current) w.setChoosing(false); }} className="m-auto w-[min(26rem,92vw)] rounded-2xl border border-line bg-panel p-6 text-ink backdrop:bg-navy/50">
      <h2 className="t-h2 mb-1">Connect a wallet</h2>
      <p className="t-small mb-4 text-muted">Your wallet is your account here. Nothing is sent until you approve it in the wallet.</p>
      <ul className="flex flex-col gap-2">
        {w.options.map((o) => (
          <li key={o.id}>
            <button onClick={() => pick(o.id)} disabled={!!busy}
              className="flex w-full items-center gap-3 rounded-lg border border-line px-3 py-2.5 text-left hover:border-signal disabled:opacity-50">
              {o.icon ? <img src={o.icon} alt="" width={24} height={24} /> : <span className="h-6 w-6 rounded bg-line" />}
              <span className="flex-1">{o.name}</span>
              {busy === o.id && <span className="t-small text-muted">Check your wallet…</span>}
            </button>
          </li>
        ))}
      </ul>
      {!w.options.length && <Notice>No wallet found in this browser. Install MetaMask, Rabby or Coinbase Wallet, then reload this page.</Notice>}
      {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
      <div className="mt-5 text-right"><Button quiet onClick={() => w.setChoosing(false)}>Close</Button></div>
    </dialog>
  );
}
