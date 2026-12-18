"use client";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { ContractAddress } from "@/components/ContractAddress";
import { ModelCard } from "@/components/ModelCard";
import { Arrow, SectionHead, useLoad } from "@/components/ui";
import { readModels } from "@/lib/chain";
import { config } from "@/lib/config";

const PRINCIPLES: [string, string][] = [
  ["Pool knowledge", "A group brings what it knows about one niche: examples only its members could write."],
  ["Sealed training", "Uploads are encrypted on arrival, trained on inside the vault, then deleted."],
  ["Measured shares", "Each member owns exactly what their data improved the model on a hidden test."],
  ["Paid per answer", "People and AI agents pay per question. 95% goes straight to the owners."],
];

/** Home is a stack of full-width bands: each band runs edge to edge and keeps its text inset inside. */
export default function Home() {
  const { data: models } = useLoad(readModels, []);
  const featured = (models ?? []).slice().sort((a, b) => Number(b.queries - a.queries)).slice(0, 3);
  const sum = (f: (m: NonNullable<typeof models>[number]) => number | bigint) => (models ?? []).reduce((s, m) => s + Number(f(m)), 0);
  const stats: [string, number | undefined][] = [
    ["models", models?.length], ["members", models && sum((m) => m.members)],
    ["training rounds", models && sum((m) => m.rounds)], ["paid answers", models && sum((m) => m.queries)],
  ];
  return (
    <div className="full">
      <Hero />

      <section aria-labelledby="principles" className="bg-navy py-20 text-[#e8eaf5] md:py-24">
        <h2 id="principles" className="sr-only">What Collegium does</h2>
        <dl className="pad-x grid gap-x-10 gap-y-12 sm:grid-cols-2 lg:grid-cols-4">
          {PRINCIPLES.map(([title, text]) => (
            <div key={title}>
              <dt className="font-serif text-[2rem] leading-tight text-white">{title}</dt>
              <dd className="mt-3 text-[#c3c8e2]">{text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="py-28 md:py-36">
        <div className="pad-x">
          <SectionHead title="From what a group knows to a model it owns"
            lead="Members send examples into a sealed vault. The vault trains, measures each member's effect, and records the result on-chain." />
        </div>
        <Flow />
        <FlowNotes />
      </section>

      <section className="bg-[color-mix(in_srgb,var(--ink)_4%,var(--paper))] py-28 md:py-36">
        <div className="pad-x">
          <SectionHead title="The people who teach it are the ones paid"
            lead="No black-box scores and no free riding: every share traces back to a measured improvement." />
          <div className="grid gap-6 md:grid-cols-3">
            <ArtCard img="/art/temple.webp" title="Shares follow results" overlay={<ErrorChart />}
              text="Each round the vault scores every member by how much their data lowered the model's error on a hidden test only it can read." />
            <ArtCard img="/art/scroll.webp" title="Your data stays sealed" overlay={<UploadChecks />}
              text="Uploads are encrypted the moment they reach the vault and deleted after training. Not even the creator can read them." />
            <ArtCard img="/art/arena.webp" title="Open to any asker" overlay={<PaidAnswer />}
              text="People pay per answer in the browser; AI agents call the same models over plain HTTP. Free models need nothing at all." />
          </div>
          <dl className="mt-20 grid grid-cols-2 gap-y-10 md:grid-cols-4">
            {stats.map(([k, v]) => (
              <div key={k} className="flex flex-col-reverse">
                <dt className="mt-1 text-muted">{k}</dt>
                <dd className="t-num font-serif text-6xl leading-none text-signal">{v === undefined ? "…" : Number(v).toLocaleString()}</dd>
              </div>
            ))}
          </dl>
          <p className="t-small mt-6 text-muted">Read live from the contract on {config.chainName}.</p>
        </div>
      </section>

      <section className="py-28 md:py-36">
        <div className="pad-x">
          <SectionHead title="Built for niches general AI misses"
            lead="When the answer has to be right, a group that knows the field beats a model trained on everything." />
          <div className="grid gap-x-8 gap-y-14 md:grid-cols-3">
            {ARENA.map((a) => <ArenaCard key={a.img} {...a} />)}
          </div>
          <p className="mt-14">
            <Link href="/models" className="inline-flex items-center gap-2 font-medium text-signal hover:underline hover:underline-offset-4">Browse every model and the niches they cover <Arrow /></Link>
          </p>
        </div>
      </section>

      {featured.length > 0 && (
        <section className="bg-[color-mix(in_srgb,var(--ink)_4%,var(--paper))] py-28 md:py-36">
          <div className="pad-x">
            <SectionHead title="Models people ask most"
              lead={`Every figure on these cards is read from the contract on ${config.chainName}.`} />
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {featured.map((m) => <ModelCard key={m.id} m={m} />)}
            </div>
            <p className="mt-14">
              <Link href="/models" className="inline-flex items-center gap-2 font-medium text-signal hover:underline hover:underline-offset-4">See every model <Arrow /></Link>
            </p>
          </div>
        </section>
      )}
    </div>
  );
}

function Hero() {
  return (
    <section className="grid items-center gap-y-6 pb-16 pt-14 lg:grid-cols-[1fr_1.05fr] lg:pb-24 lg:pt-20">
      <div className="pad-x lg:pr-0">
        <h1 className="t-display">Expert AI, owned by the people who taught it.</h1>
        <p className="t-lead measure mt-6">
          A group pools what it knows to train an open model on one niche. Every member owns a share equal to how much their data made the
          model better, and is paid each time it answers.
        </p>
        <div className="mt-9 flex flex-wrap items-center gap-3">
          <Link href="/create" className="inline-flex items-center gap-2 rounded-full bg-signal px-6 py-3 font-medium text-signal-ink transition hover:brightness-110 active:scale-[.98]">Create a model <Arrow /></Link>
          <Link href="/models" className="inline-flex items-center gap-2 rounded-full bg-[color-mix(in_srgb,var(--ink)_7%,var(--paper))] px-6 py-3 font-medium transition-colors hover:text-signal">Ask a model</Link>
          <Link href="/models?filter=join" className="px-2 py-3 font-medium text-signal hover:underline hover:underline-offset-4">Join a group</Link>
        </div>
        <ContractAddress className="mt-10" />
        <p className="t-small mt-3 text-muted">Shares recorded on-chain. Training is free for creators.</p>
      </div>
      <img src="/art/hero-scholar.webp?v=2" alt="Engraving of a scholar drafting plans at a workbench, with network lines drawn around him"
        width={1290} height={610} className="art block w-full" />
    </section>
  );
}

const ARENA = [
  { img: "/art/arena-duel.webp", title: "Outsmart a general chatbot", tag: "Proven on a hidden test",
    alt: "Two gladiators face each other in a crowded arena, drawn in black and white",
    text: "A model trained on what one group knows answers where a general chatbot guesses, and the hidden test shows by how much." },
  { img: "/art/arena-scale.webp", title: "Bigger with every round", tag: "Up to 35B models",
    alt: "Technical drawing of a Roman amphitheatre in cross-section",
    text: "Each round trains on the last one with new members' data, from small open models on the vault to 35B models on River and Tinker." },
  { img: "/art/arena-guard.webp", title: "Built to be trusted", tag: "Signed on-chain",
    alt: "A gladiator in a crested helmet holding a round shield",
    text: "Data is sealed to the vault, every round is signed, and every share and payment is a contract event anyone can check." },
];

function ArenaCard({ img, title, text, tag, alt }: (typeof ARENA)[number]) {
  return (
    <article className="flex flex-col">
      <div className="relative aspect-[4/3] overflow-hidden rounded-[6px] bg-panel">
        <img src={img} alt={alt} className="absolute inset-0 h-full w-full object-cover grayscale transition-transform duration-700 hover:scale-[1.03]" loading="lazy" />
      </div>
      <h3 className="mt-6 font-serif text-[1.9rem] leading-tight">{title}</h3>
      <p className="mt-2">{text}</p>
      <p className="t-small mt-3 text-signal">{tag}</p>
    </article>
  );
}

function ArtCard({ img, title, text, overlay }: { img: string; title: string; text: string; overlay: ReactNode }) {
  return (
    <article className="card flex flex-col p-4 sm:p-5">
      <div className="relative h-64 overflow-hidden rounded-[6px] bg-paper">
        <img src={img} alt="" className="art absolute inset-y-0 left-0 h-full w-[62%] object-contain object-left-bottom" />
        <div className="absolute right-3 top-1/2 w-[46%] -translate-y-1/2">{overlay}</div>
      </div>
      <h3 className="mt-6 px-1 font-serif text-[1.9rem] leading-tight">{title}</h3>
      <p className="mt-2 px-1 pb-2">{text}</p>
    </article>
  );
}

/* Small interface sketches laid over the engravings, as in a product sheet. Values are examples. */
const Mini = ({ children }: { children: ReactNode }) => (
  <div data-ui className="rounded-[6px] bg-panel p-3 text-[0.8125rem]">{children}</div>
);

function ErrorChart() {
  return (
    <Mini>
      <p className="flex items-center justify-between text-muted">Error, hidden test <span className="font-medium text-signal">−52%</span></p>
      <svg viewBox="0 0 120 56" className="mt-2 w-full" fill="none" aria-hidden>
        <path d="M0 55.5H120M0 28H120" stroke="var(--line)" />
        <path d="M2 8 L24 12 L44 22 L64 26 L84 38 L104 42 L118 47 V56 H2Z" fill="var(--signal)" fillOpacity=".08" />
        <path d="M2 8 L24 12 L44 22 L64 26 L84 38 L104 42 L118 47" stroke="var(--signal)" strokeWidth="1.6" />
        <circle cx="84" cy="38" r="3" fill="var(--panel)" stroke="var(--signal)" strokeWidth="1.5" />
      </svg>
      <p className="mt-1 text-muted">Round 1 to round 6</p>
    </Mini>
  );
}

function UploadChecks() {
  return (
    <Mini>
      {["Valid JSONL", "Within size limit", "Sealed to the vault"].map((t, i) => (
        <div key={t} className="py-1.5">
          <p className="flex items-center gap-1.5 font-medium"><Check /> {t}</p>
          <span className="mt-1.5 block h-1 rounded bg-line" style={{ width: `${88 - i * 18}%` }} />
        </div>
      ))}
    </Mini>
  );
}

function PaidAnswer() {
  return (
    <Mini>
      {[["Question", "signed by the asker"], ["Model answers", "inside the vault"], ["95% to owners", "split by shares"]].map(([t, d], i) => (
        <div key={t} className="relative flex items-start gap-2 py-1.5">
          {i < 2 && <span aria-hidden className="absolute left-[4.5px] top-5 h-full w-px bg-signal/40" />}
          <span className={`relative mt-1 h-2.5 w-2.5 shrink-0 rounded-sm border border-signal ${i === 2 ? "bg-signal" : "bg-panel"}`} />
          <span><span className="block font-medium">{t}</span><span className="text-muted">{d}</span></span>
        </div>
      ))}
    </Mini>
  );
}

const Check = () => <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden fill="none" stroke="var(--signal)" strokeWidth="1.6"><path d="M2 6.5l2.5 2.5L10 3.5" /></svg>;

const INPUTS: [string, number, number, string][] = [
  // label, left x, width, icon path (16px box)
  ["Clinical notes", 170, 168, "M4 2h6l3 3v9H4zM10 2v3h3M6.5 8h4M6.5 11h4"],
  ["Q&A pairs", 120, 134, "M2 3h12v8H7l-3 3v-3H2z"],
  ["Lab protocols", 40, 168, "M6 2h4M7 2v4l-4 7.5a1 1 0 0 0 1 1.5h8a1 1 0 0 0 1-1.5L9 6V2"],
  ["Case files", 130, 128, "M2 4h4l1.5 1.5H14V13H2z"],
  ["Field experience", 80, 196, "M8 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3 14c.6-2.6 2.6-4 5-4s4.4 1.4 5 4"],
];
// Neon pulses: inputs fire in turn, the vault breathes, then the outputs light up (seconds).
const NEON_DUR = 2.6;
const neon = (delay: number) => ({ "--delay": `${delay.toFixed(2)}s`, "--dur": `${NEON_DUR}s` }) as CSSProperties;

const OUTPUTS: [string, string][] = [
  ["Shares on-chain", "Measured per member"],
  ["A sharper model", "Lower test error"],
  ["Paid answers", "95% to the owners"],
];

/** An orthogonal connector with rounded bends, from (x1,y1) across to bx, then to (x2,y2). */
function ortho(x1: number, y1: number, bx: number, x2: number, y2: number, r = 12) {
  if (Math.abs(y2 - y1) < 2 * r) return `M${x1} ${y1} H${bx} V${y2} H${x2}`;
  const d = Math.sign(y2 - y1);
  return `M${x1} ${y1} H${bx - r} Q${bx} ${y1} ${bx} ${y1 + d * r} V${y2 - d * r} Q${bx} ${y2} ${bx + r} ${y2} H${x2}`;
}

/** Inputs flow into the sealed vault and out as shares, a better model and paid answers. */
function Flow() {
  const inY = INPUTS.map((_, i) => 110 + i * 64);
  const portIn = [220, 230, 238, 246, 256];
  const bendIn = [400, 372, 0, 372, 400];
  const outY = [120, 238, 356];
  const portOut = [226, 238, 250];
  const inPaths = INPUTS.map(([, x, w], i) => (i === 2 ? `M${x + w} ${inY[i]} H452` : ortho(x + w, inY[i], bendIn[i], 452, portIn[i])));
  const outPaths = OUTPUTS.map((_, i) => ortho(728, portOut[i], 790, 856, outY[i]));
  const inDelay = (i: number) => -i * 0.52;
  const outDelay = (i: number) => 1.1 + i * 0.35;
  // A pulse is a soft wide trail with a bright core at its head (the core starts 17 of 100 units ahead).
  const pulse = (d: string, delay: number) => (
    <g key={d} fill="none" strokeLinecap="round">
      <path d={d} pathLength={100} className="neon-run neon-trail" stroke="var(--neon)" strokeWidth="6" strokeOpacity=".35" filter="url(#neonSoft)" style={neon(delay)} />
      <path d={d} pathLength={100} className="neon-run" stroke="var(--neon)" strokeWidth="2.4" filter="url(#neonGlow)" style={neon(delay - 0.17 * NEON_DUR)} />
    </g>
  );
  return (
    <div className="relative pad-x">
      <svg viewBox="0 0 1120 470" className="mx-auto hidden max-h-[560px] w-full md:block" role="img"
        aria-label="Member data such as clinical notes and case files flows into the sealed vault, which outputs on-chain shares, a better model and paid answers">
        <defs>
          <pattern id="g" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M28 0H0V28" fill="none" stroke="var(--grid)" strokeOpacity=".6" /></pattern>
          <radialGradient id="fade"><stop offset=".55" stopColor="#fff" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
          <mask id="m"><rect x="300" y="40" width="520" height="420" fill="url(#fade)" /></mask>
          <linearGradient id="body" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: "var(--panel)" }} />
            <stop offset=".55" style={{ stopColor: "color-mix(in srgb, var(--line) 45%, var(--panel))" }} />
            <stop offset="1" style={{ stopColor: "color-mix(in srgb, var(--line) 95%, var(--panel))" }} />
          </linearGradient>
          <filter id="lift" x="-20%" y="-30%" width="140%" height="180%"><feDropShadow dx="0" dy="14" stdDeviation="14" floodColor="#141b3d" floodOpacity=".16" /></filter>
          {/* userSpaceOnUse: the straight pipe has a zero-height box, which would blank a box-relative filter. */}
          <filter id="neonGlow" filterUnits="userSpaceOnUse" x="0" y="0" width="1120" height="470">
            <feGaussianBlur stdDeviation="2.4" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          <filter id="neonSoft" filterUnits="userSpaceOnUse" x="0" y="0" width="1120" height="470"><feGaussianBlur stdDeviation="4" /></filter>
          <radialGradient id="neonHalo">
            <stop offset="0" style={{ stopColor: "var(--neon)" }} stopOpacity=".5" />
            <stop offset=".6" style={{ stopColor: "var(--neon)" }} stopOpacity=".15" />
            <stop offset="1" style={{ stopColor: "var(--neon)" }} stopOpacity="0" />
          </radialGradient>
          <clipPath id="neonBar"><rect x="548" y="288" width="84" height="5" rx="2.5" /></clipPath>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M1 1l8 4-8 4" fill="none" stroke="var(--muted)" strokeWidth="1.5" /></marker>
        </defs>

        <text x="190" y="52" textAnchor="middle" fontSize="15" fontWeight="600" fill="var(--ink)">What members send</text>
        <text x="980" y="52" textAnchor="middle" fontSize="15" fontWeight="600" fill="var(--ink)">What comes out</text>

        <g fill="none" stroke="var(--muted)" strokeOpacity=".55" strokeWidth="1.3">
          {inPaths.map((d) => <path key={d} d={d} />)}
          {outPaths.map((d) => <path key={d} d={d} markerEnd="url(#arrow)" />)}
        </g>
        <g aria-hidden>
          {inPaths.map((d, i) => pulse(d, inDelay(i)))}
          {outPaths.map((d, i) => pulse(d, outDelay(i)))}
          {outPaths.map((_, i) => (
            <circle key={i} cx="852" cy={outY[i]} r="3.5" fill="var(--neon)" filter="url(#neonGlow)" className="neon-port" style={neon(outDelay(i) + 0.45 * NEON_DUR)} />
          ))}
        </g>
        {[[bendIn[0], 165], [330, inY[2]], [bendIn[4], 300]].map(([x, y]) => (
          <g key={`${x}-${y}`} transform={`translate(${x - 9} ${y - 9})`}>
            <rect width="18" height="18" rx="4" fill="var(--panel)" stroke="var(--line)" />
            <path d="M5 7h8l-2-2M13 11H5l2 2" fill="none" stroke="var(--muted)" strokeWidth="1.1" />
          </g>
        ))}

        {INPUTS.map(([t, x, w, icon], i) => (
          <g key={t}>
            <rect x={x} y={inY[i] - 20} width={w} height="40" rx="8" fill="var(--panel)" stroke="var(--line)" />
            <path d={icon} transform={`translate(${x + 14} ${inY[i] - 8})`} fill="none" stroke="var(--ink)" strokeWidth="1.2" strokeLinejoin="round" />
            <text x={x + 38} y={inY[i] + 5} fontSize="14.5" fill="var(--ink)">{t}</text>
            <circle cx={x + w} cy={inY[i]} r="4" fill="var(--panel)" stroke="var(--muted)" />
            <circle cx={x + w} cy={inY[i]} r="3" fill="var(--neon)" filter="url(#neonGlow)" className="neon-port" style={neon(inDelay(i) - 0.5 * NEON_DUR)} aria-hidden />
          </g>
        ))}

        {/* The sealed vault: a pressure capsule with pipes on both ends, breathing light while it works. */}
        <ellipse cx="590" cy="238" rx="190" ry="110" fill="url(#neonHalo)" className="neon-halo" aria-hidden />
        <g filter="url(#lift)">
          <rect x="446" y="208" width="26" height="60" rx="5" fill="url(#body)" stroke="var(--line)" />
          <rect x="708" y="208" width="26" height="60" rx="5" fill="url(#body)" stroke="var(--line)" />
          <rect x="466" y="170" width="248" height="136" rx="54" fill="url(#body)" stroke="var(--line)" strokeWidth="1.2" />
        </g>
        <rect x="466" y="170" width="248" height="136" rx="54" pathLength={100} fill="none" stroke="var(--neon)" strokeWidth="2.2"
          strokeLinecap="round" filter="url(#neonGlow)" className="neon-ring" aria-hidden />
        <path d="M506 172.5v131M674 172.5v131" stroke="var(--line)" />
        <rect x="514" y="180" width="152" height="10" rx="5" fill="#fff" fillOpacity=".75" />
        <rect x="548" y="288" width="84" height="5" rx="2.5" fill="var(--signal)" fillOpacity=".45" />
        <g clipPath="url(#neonBar)" aria-hidden><rect x="578" y="286" width="24" height="9" fill="var(--neon)" filter="url(#neonGlow)" className="neon-scan" /></g>
        <g transform="translate(524 222)" fill="none" stroke="var(--ink)" strokeWidth="1.6">
          <circle cx="13" cy="13" r="10" />
          <path d="M13 1v24M1 13h24" strokeOpacity=".4" />
          <rect x="9" y="9" width="8" height="8" fill="var(--ink)" stroke="none" />
        </g>
        <text x="560" y="234" fontSize="15" fontWeight="700" letterSpacing=".6" fill="var(--ink)">SEALED VAULT</text>
        <text x="560" y="254" fontSize="12.5" letterSpacing=".4" fill="var(--muted)">TRAIN, SCORE, SIGN</text>

        {OUTPUTS.map(([t, d], i) => (
          <g key={t} transform={`translate(860 ${outY[i] - 50})`}>
            <rect width="250" height="100" rx="10" fill="var(--panel)" stroke="var(--line)" />
            <text x="16" y="28" fontSize="15" fontWeight="600" fill="var(--ink)">{t}</text>
            <text x="16" y="48" fontSize="12.5" fill="var(--muted)">{d}</text>
            {i === 0 && [0, 1, 2, 3].map((k) => <circle key={k} cx={26 + k * 16} cy="74" r="8" style={{ fill: `var(--s${k + 1})` }} stroke="var(--panel)" strokeWidth="2" />)}
            {i > 0 && (
              <g transform="translate(16 64)">
                <rect width={i === 1 ? 76 : 70} height="22" rx="11" fill="none" stroke="var(--line)" />
                <text x="11" y="15" fontSize="11.5" fill="var(--ink)">{i === 1 ? "Hidden test" : "Per answer"}</text>
              </g>
            )}
            <g transform="translate(160 14)">
              <rect width="76" height="72" rx="6" fill="var(--paper)" stroke="var(--line)" />
              {i === 0 && [[41, 27, 19, 13], [33, 30, 22, 15], [46, 21, 20, 13]].map((row, r) => {
                let x = 8;
                return row.map((p, k) => { const w = p * 0.6; const el = <rect key={`${r}${k}`} x={x} y={14 + r * 18} width={w} height="9" style={{ fill: `var(--s${k + 1})` }} />; x += w; return el; });
              })}
              {i === 1 && <path d="M8 18 L22 22 L34 34 L48 38 L60 50 L68 54" fill="none" stroke="var(--signal)" strokeWidth="1.6" />}
              {i === 2 && <><path d="M8 60 C 30 58, 40 30, 66 16" fill="none" stroke="var(--signal)" strokeWidth="1.6" /><path d="M60 14l7 1.5-2 7" fill="none" stroke="var(--signal)" strokeWidth="1.4" /></>}
              {i > 0 && <path d="M8 64.5H68" stroke="var(--line)" />}
            </g>
          </g>
        ))}
      </svg>
      <ol className="flex flex-col gap-3 md:hidden">
        <li className="t-small text-muted">Members send: {INPUTS.map((x) => x[0]).join(", ").toLowerCase()}.</li>
        <li className="rounded-full bg-signal px-4 py-3 text-center text-sm font-medium text-signal-ink">Sealed vault: train, score, sign</li>
        {OUTPUTS.map(([t, d]) => <li key={t} className="rounded-[6px] bg-panel px-4 py-3"><span className="font-semibold">{t}</span><span className="t-small block text-muted">{d}</span></li>)}
      </ol>
    </div>
  );
}

function FlowNotes() {
  const tiles = [
    "M4 7V5a4 4 0 0 1 8 0v2M3 7h10v7H3z", "M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4z", "M2 8h3l2-4 2 8 2-4h3",
    "M5 5h6v6H5zM8 1v4M8 11v4M1 8h4M11 8h4", "M3 3h10v10H3zM6 6h4v4H6z", "M6 10l4-4M5 7l-1 1a2.1 2.1 0 0 0 3 3l1-1M11 9l1-1a2.1 2.1 0 0 0-3-3L8 6",
  ];
  return (
    <div className="pad-x mt-14">
      <div className="mx-auto grid max-w-3xl gap-10 sm:grid-cols-2">
        <div className="flex gap-4">
          <div className="grid shrink-0 grid-cols-3 gap-1.5 self-start">
            {tiles.map((d) => (
              <span key={d} className="flex h-8 w-8 items-center justify-center rounded-md bg-panel">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="var(--ink)" strokeWidth="1.2" aria-hidden><path d={d} /></svg>
              </span>
            ))}
          </div>
          <p><span className="font-medium">Sealed end to end</span><span className="t-small mt-1 block text-muted">Uploads are encrypted to the vault&apos;s key in your browser before they leave it.</span></p>
        </div>
        <div className="flex gap-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-panel">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="var(--muted)" strokeWidth="1.4" aria-hidden><path d="M15 9a6 6 0 0 1-10.5 4M3 9a6 6 0 0 1 10.5-4M13.5 2v3h-3M4.5 16v-3h3" /></svg>
          </span>
          <p><span className="font-medium">Recorded on-chain</span><span className="t-small mt-1 block text-muted">Every round, share and payment is a contract event anyone can check.</span></p>
        </div>
      </div>
    </div>
  );
}
