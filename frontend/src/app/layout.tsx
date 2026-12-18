import type { Metadata } from "next";
import Link from "next/link";
import { Geist, Geist_Mono, Instrument_Serif } from "next/font/google"; // Geist Mono: only literal code blocks taste-skill-ignore
import { Header, Mark } from "@/components/Header";
import { Arrow } from "@/components/ui";
import { config } from "@/lib/config";
import { WalletProvider } from "@/lib/wallet";
import "./globals.css";

const sans = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const mono = Geist_Mono( // taste-skill-ignore
  { subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });
const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", variable: "--font-instrument", display: "swap" });

export const metadata: Metadata = {
  title: { default: config.name, template: `%s | ${config.name}` },
  description: "Expert AI models trained on a group's own knowledge, owned by the people whose data improved them.",
};

// Runs before paint so the saved theme never flashes. Light is the default; dark only when chosen.
const themeScript = `try{document.documentElement.dataset.theme=localStorage.getItem("collegium_theme")||"light"}catch(e){}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${serif.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body className="flex min-h-svh flex-col">
        <WalletProvider>
          <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-20 focus:bg-panel focus:p-2">Skip to content</a>
          <Header />
          <div className="guides flex-1">
            <main id="main" className="relative w-full">{children}</main>
          </div>
          <Footer />
        </WalletProvider>
      </body>
    </html>
  );
}

const COLUMNS: [string, [string, string][]][] = [
  ["Product", [["/models", "Models"], ["/create", "Create a model"], ["/earnings", "Earnings"], ["/stats", "Stats"]]],
  ["Learn", [["/guide", "How it works"], ["/agents", "For agents and developers"], ["/agent-setup.md", "Agent setup file"], ["/token", "Token"]]],
  ["Company", [["/careers", "Careers"]]],
  ["Legal", [["/terms", "Terms of use"], ["/privacy", "Privacy"], ["/acceptable-use", "Acceptable use"]]],
];

function Footer() {
  return (
    <footer className="bg-navy text-[#e8eaf5]">
      <div className="gutter">
        <section className="grid gap-10 py-24 md:grid-cols-[1.3fr_1fr] md:items-end md:py-32">
          <div>
            <h2 className="t-display text-white">Know a niche better than any chatbot?</h2>
            <p className="t-lead mt-5 max-w-xl text-[#c3c8e2]">Start a model for it, bring in the people who know it too, and own what you train together.</p>
          </div>
          <div className="flex flex-col items-start gap-4 md:items-end">
            <div className="flex flex-wrap gap-3">
              <Link href="/create" className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 font-medium text-navy transition-colors hover:bg-[#dfe3f5]">Create a model <Arrow /></Link>
              <Link href="/models" className="inline-flex items-center gap-2 rounded-full bg-white/10 px-6 py-3 font-medium transition-colors hover:bg-white/20">Browse models</Link>
            </div>
            <p className="t-small text-[#9aa1c0]">Training is free for creators. Members only need a wallet.</p>
          </div>
        </section>

        <div className="grid grid-cols-2 gap-x-6 gap-y-10 py-14 md:grid-cols-[1.6fr_repeat(4,1fr)]">
          <div className="col-span-2 md:col-span-1">
            <p className="flex items-center gap-2.5 text-lg font-semibold text-white"><span className="text-[#7c93ff]"><Mark /></span>{config.name}</p>
            <p className="t-small mt-3 max-w-xs text-[#9aa1c0]">Expert AI, owned by the people whose knowledge trained it.</p>
            <div className="mt-5 flex gap-4 text-[#9aa1c0]">
              {config.social && <a href={config.social} target="_blank" rel="noreferrer" className="hover:text-white">X</a>}
              {config.email && <a href={`mailto:${config.email}`} className="hover:text-white">{config.email}</a>}
            </div>
          </div>
          {COLUMNS.map(([title, links]) => (
            <nav key={title} aria-label={title}>
              <p className="t-small mb-3 font-medium text-white">{title}</p>
              <ul className="flex flex-col gap-2.5">
                {links.map(([href, label]) => <li key={href}><Link href={href} className="t-small text-[#9aa1c0] transition-colors hover:text-white">{label}</Link></li>)}
              </ul>
            </nav>
          ))}
        </div>
        <div className="t-small flex flex-wrap justify-between gap-2 pb-8 pt-4 text-[#8d94b8]"><p>{config.name}</p><p>Shares, payments and withdrawals are recorded on-chain.</p></div>
      </div>
    </footer>
  );
}
