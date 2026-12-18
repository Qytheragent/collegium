"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { joinLabel } from "@/components/ModelCard";
import { Amount, Button, Notice, OwnershipStrip, Section, TxLink, stageText, useLoad } from "@/components/ui";
import {
  explain, readApplicants, readContributor, readEarnings, readModel, readOwners, readRoundResults, readRounds, tokenInfo, type Model,
} from "@/lib/chain";
import { config, ETH } from "@/lib/config";
import {
  JOB_STATES, LIMITS, TRADE_EXAMPLE, betterBy, checkJsonl, type Trainer, formatUnits, messages, parseUnits, queryHash, sealToVault, sha256Hex, sharePct, shortAddr, toBase64,
} from "@/lib/core";
import { vault, type Job, type Waiting } from "@/lib/vault";
import { useWallet } from "@/lib/wallet";

type Token = { symbol: string; decimals: number };
const msg = messages(config.signPrefix, config.contract, config.chainId);
const now = () => Math.floor(Date.now() / 1000);

/** Busy text and a result note for one wallet action. */
function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const run = useCallback(async (fn: (say: (s: string) => void) => Promise<string | void>) => {
    setNote(null);
    try {
      const ok = await fn(setBusy);
      if (ok) setNote({ tone: "ok", text: ok });
    } catch (e) {
      setNote({ tone: "error", text: explain(e) });
    } finally {
      setBusy(null);
    }
  }, []);
  return { busy, note, run, setNote };
}
const Result = ({ a }: { a: ReturnType<typeof useAction> }) => (
  <>{a.busy && <p className="t-small text-muted" aria-live="polite">{a.busy}</p>}{a.note && <Notice tone={a.note.tone}>{a.note.text}</Notice>}</>
);

export function ModelView() {
  const { id: raw } = useParams<{ id: string }>();
  const id = Number(raw);
  const { data: m, error, reload } = useLoad(() => readModel(id), [id]);
  const [token, setToken] = useState<Token>();
  const w = useWallet();
  const { data: me, reload: reloadMe } = useLoad(
    async () => (w.address ? readContributor(id, w.address) : null), [id, w.address]);
  const { data: owners, reload: reloadOwners } = useLoad(() => readOwners(id), [id]);
  useEffect(() => { if (m) tokenInfo(m.payToken).then(setToken); }, [m]);

  const refresh = useCallback(() => { reload(); reloadMe(); reloadOwners(); }, [reload, reloadMe, reloadOwners]);

  if (!Number.isInteger(id) || id < 0) return <Notice tone="error">That is not a model number.</Notice>;
  if (error) return <Notice tone="error">{/no such model|reverted|NoSuchModel/i.test(error) ? `There is no model #${id}.` : `Could not read this model: ${error}`}</Notice>;
  if (!m) return <p className="text-muted">Reading this model from the chain…</p>;

  const isCreator = !!w.address && w.address.toLowerCase() === m.creator.toLowerCase();
  const isMember = me?.status === "Member";
  return (
    <div className="flex flex-col gap-12">
      <Head m={m} token={token} owners={owners ?? []} />
      <div className="grid gap-12 lg:grid-cols-[1.35fr_1fr]">
        <div className="flex flex-col gap-12">
          <Ask m={m} token={token} onPaid={refresh} />
          <AskBase m={m} />
        </div>
        <div className="flex flex-col gap-12">
          {m.open && !isMember && <Join m={m} status={me?.status} onDone={refresh} />}
          {isMember && m.open && <YourData m={m} />}
          <Earnings m={m} token={token} onDone={refresh} />
        </div>
      </div>
      <Training m={m} isCreator={isCreator} onRound={refresh} />
      <Owners m={m} token={token} owners={owners} />
      <Rounds m={m} />
      {isCreator && <CreatorPanel m={m} token={token} onDone={refresh} />}
    </div>
  );
}

function Head({ m, token, owners }: { m: Model; token?: Token; owners: { account: string; shares: bigint }[] }) {
  const better = betterBy(m.rounds, m.baseEvalMilli, m.evalMilli);
  const toOwners = m.totalRevenue - (m.totalRevenue * 500n) / 10000n;
  return (
    <header className="flex flex-col gap-8">
      <div className="measure">
        <h1 className="t-display">{m.name}</h1>
        <p className="mt-3 text-muted">
          {m.domain}. Fine-tuned from{" "}
          <a className="underline decoration-line underline-offset-4 hover:decoration-ink" href={`https://huggingface.co/${m.baseModel}`} target="_blank" rel="noreferrer">{m.baseModel}</a>
          {" "}by <span className="t-num">{shortAddr(m.creator)}</span>. {joinLabel(m)}.
        </p>
        <p className="t-lead mt-5">{m.description}</p>
      </div>
      <div className="grid gap-8 md:grid-cols-[1.4fr_1fr]">
        <div>
          <p className="t-small mb-2 text-muted">Hidden-test error, lower is better</p>
          {m.rounds > 0 ? (
            <>
              <p className="t-h1 t-num">{(m.baseEvalMilli / 1000).toFixed(3)} <span className="text-muted">to</span> {(m.evalMilli / 1000).toFixed(3)}</p>
              <p className="mt-1 text-muted">{better}% better than the open model it started from, after {m.rounds} round{m.rounds === 1 ? "" : "s"}.</p>
            </>
          ) : <p className="t-h2 text-muted">Not trained yet</p>}
          <div className="mt-6"><OwnershipStrip owners={owners} total={m.totalShares} height={18} /></div>
        </div>
        <dl className="grid grid-cols-2 content-start gap-x-6 gap-y-5">
          <div><dt className="t-small text-muted">Members</dt><dd className="t-h2 t-num">{m.members}</dd></div>
          <div><dt className="t-small text-muted">Questions answered</dt><dd className="t-h2 t-num">{m.queries.toString()}</dd></div>
          <div><dt className="t-small text-muted">Per question</dt><dd className="t-h3">{m.free ? "Free" : <Amount v={m.queryPrice} token={token} />}</dd></div>
          <div><dt className="t-small text-muted">Paid to owners</dt><dd className="t-h3"><Amount v={toOwners} token={token} /></dd></div>
        </dl>
      </div>
    </header>
  );
}

function Ask({ m, token, onPaid }: { m: Model; token?: Token; onPaid: () => void }) {
  const w = useWallet();
  const a = useAction();
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [paid, setPaid] = useState<{ tx: `0x${string}`; question: string; payer: string } | null>(null);

  const ask = () => a.run(async (say) => {
    setAnswer(null);
    const question = q.trim();
    if (m.free) {
      say("Answering…");
      setAnswer((await vault.ask(m.id, { question })).answer);
      return;
    }
    // A payment already made for this exact question is reused, so a failed answer never costs twice.
    let p = paid && paid.question === question ? paid : null;
    if (!p) {
      const payer = await w.requireAddress();
      if (!payer) return;
      await w.approveIfNeeded(m.payToken, m.queryPrice, (s) => say(s === "wallet" ? "Approve the token in your wallet…" : "Waiting for the approval…"));
      const tx = await w.write({ functionName: "payForQuery", args: [BigInt(m.id), m.queryPrice, await queryHash(question), "site"], value: m.payToken.toLowerCase() === ETH ? m.queryPrice : undefined },
        (s) => say(s === "wallet" ? "Pay in your wallet…" : "Waiting for the payment…"));
      p = { tx, question, payer };
      setPaid(p);
    }
    say("Paid. Answering…");
    setAnswer((await vault.ask(m.id, { question, payment_tx: p.tx, payer: p.payer })).answer);
    setPaid(null);
    onPaid();
  });

  return (
    <Section title={`Ask ${m.name}`} aside="The model this group trained on its own data">
      <label htmlFor="ask" className="sr-only">Your question</label>
      <textarea id="ask" className="field min-h-32" value={q} maxLength={LIMITS.question} onChange={(e) => setQ(e.target.value)} placeholder={`Ask something in ${m.domain}`} />
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <Button onClick={ask} disabled={!q.trim() || !!a.busy}>
          {m.free ? "Ask for free" : paid && paid.question === q.trim() ? "Get the answer you paid for" : <>Pay&nbsp;<Amount v={m.queryPrice} token={token} />&nbsp;and ask</>}
        </Button>
        <Result a={a} />
      </div>
      <p className="t-small mt-3 text-muted">
        {m.free ? "Free to ask: the owners chose to share this model." : "The payment carries only a fingerprint of your question, never the question itself. 95% goes to the model's owners."}
      </p>
      {paid && !a.busy && answer === null && <p className="t-small mt-2">Your payment went through (<TxLink hash={paid.tx}>payment</TxLink>). Press the button to try the answer again at no extra cost.</p>}
      {answer !== null && <blockquote className="mt-5 whitespace-pre-wrap border-l-2 border-signal pl-4 text-[1.05rem] leading-relaxed">{answer || "(The model returned an empty answer.)"}</blockquote>}
    </Section>
  );
}

function AskBase({ m }: { m: Model }) {
  const a = useAction();
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  return (
    <Section title={`Ask the original ${m.baseModel.split("/").pop()}`} aside="Always free">
      <p className="t-small mb-3 text-muted">The open model {m.name} started from, before any training. Ask both the same question to see what the group&apos;s data changed.</p>
      <label htmlFor="ask-base" className="sr-only">Question for the original model</label>
      <textarea id="ask-base" className="field min-h-24" value={q} maxLength={LIMITS.question} onChange={(e) => setQ(e.target.value)} />
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <Button quiet disabled={!q.trim() || !!a.busy} onClick={() => a.run(async (say) => { say("Answering…"); setAnswer((await vault.askBase(m.id, q.trim())).answer); })}>Ask the original</Button>
        <Result a={a} />
      </div>
      {answer !== null && <blockquote className="mt-5 whitespace-pre-wrap border-l-2 border-line pl-4 leading-relaxed">{answer}</blockquote>}
    </Section>
  );
}

function Join({ m, status, onDone }: { m: Model; status?: string; onDone: () => void }) {
  const w = useWallet();
  const a = useAction();
  const [note, setNoteText] = useState("");
  if (status === "Applied") return <Section title="Join this group"><Notice>Your application is waiting for the creator to review it.</Notice></Section>;
  if (status === "Rejected") return <Section title="Join this group"><Notice>The creator did not accept this wallet into the group.</Notice></Section>;
  const join = () => a.run(async (say) => {
    if (!(await w.requireAddress())) return;
    await w.write({ functionName: "join", args: [BigInt(m.id), note.trim()] }, (s) => say(stageText(s)));
    onDone();
    return m.approval ? "Applied. The creator will review your application." : "You joined. Upload your examples below.";
  });
  return (
    <Section title="Join this group">
      <p className="mb-4 text-muted">Bring knowledge this model should learn. You upload examples, the vault trains on them, and you own a share equal to how much they improved the model.{m.approval ? " The creator reviews every application." : ""}</p>
      {m.approval && (
        <>
          <label htmlFor="note" className="t-small mb-1 block font-semibold">About you and your data</label>
          <textarea id="note" className="field min-h-24" maxLength={LIMITS.note} value={note} onChange={(e) => setNoteText(e.target.value)} />
          <p className="t-small mb-3 mt-1 text-muted">Public and stored on-chain. Up to 500 characters.</p>
        </>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <Button onClick={join} disabled={!!a.busy}>{m.approval ? "Apply to join" : "Join"}</Button>
        <Result a={a} />
      </div>
    </Section>
  );
}

function YourData({ m }: { m: Model }) {
  const w = useWallet();
  const a = useAction();
  const [file, setFile] = useState<File | null>(null);
  const { data: mine, reload } = useLoad(async () => (w.address ? vault.myWaiting(m.id, w.address) : null), [m.id, w.address]);
  const { data: status } = useLoad(() => vault.testStatus(m.id).catch(() => null), [m.id]);
  const rl = status?.trainer === "grpo";
  const upload = () => a.run(async (say) => {
    const bytes = new Uint8Array(await file!.arrayBuffer());
    checkJsonl(bytes, LIMITS.maxLines, status?.trainer);
    say("Sign in your wallet…");
    const signature = await w.sign(msg.upload(m.id, await sha256Hex(bytes)));
    say("Uploading…");
    const r = await vault.upload(m.id, w.address!, signature, bytes);
    setFile(null);
    reload();
    return `Uploaded ${r.rows.toLocaleString()} examples. They will be used in the next training round.`;
  });
  const remove = () => a.run(async (say) => {
    const ts = now();
    say("Sign in your wallet…");
    await vault.removeData(m.id, w.address!, ts, await w.sign(msg.remove(m.id, ts)));
    reload();
    return "Your waiting data was deleted.";
  });
  return (
    <Section title="Your data">
      {mine ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[6px] bg-paper px-4 py-3">
          <span><span className="t-num font-semibold">{mine.rows.toLocaleString()}</span> examples waiting for the next round</span>
          <Button quiet onClick={remove} disabled={!!a.busy}>Delete it</Button>
        </div>
      ) : <p className="mb-4 text-muted">Nothing waiting. Each round trains only on new uploads, so the same data never earns twice.</p>}
      {rl ? (
        <div className="t-small mb-2 text-muted">
          <p>This model learns from rewards. One trade per line: what you saw before you entered (<code>q</code>), then your call and what really happened over the next 4 hours (<code>a</code>). Losing trades are welcome: it learns from the outcome, not from being right.</p>
          <pre className="mt-2 overflow-x-auto rounded-md border border-line bg-paper p-2.5"><code>{TRADE_EXAMPLE}</code></pre>
          <p className="mt-2">5 to 20,000 trades, up to 16 MB. Research, not financial advice.</p>
        </div>
      ) : <p className="t-small mb-2 text-muted">One example per line: <code>{`{"q": "a question", "a": "the answer you would give"}`}</code>. 5 to 20,000 examples, up to 16 MB. Remove names and ID numbers of other people.</p>}
      <input type="file" accept=".jsonl,.txt,application/json" aria-label="Examples file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="t-small mb-3 block" />
      <div className="flex flex-wrap items-center gap-4">
        <Button onClick={upload} disabled={!file || !!a.busy}>{mine ? "Replace with this file" : "Upload"}</Button>
        <Result a={a} />
      </div>
    </Section>
  );
}

function Earnings({ m, token, onDone }: { m: Model; token?: Token; onDone: () => void }) {
  const w = useWallet();
  const a = useAction();
  const { data: earned, reload } = useLoad(async () => (w.address ? readEarnings(m.id, w.address) : null), [m.id, w.address, m.queries]);
  return (
    <Section title="Your earnings">
      {!w.address ? <p className="text-muted">Connect your wallet to see what this model has earned you.</p> : (
        <div className="flex flex-wrap items-center gap-4">
          <p className="t-h2">{earned === undefined || earned === null ? "…" : <Amount v={earned} token={token} />}</p>
          <Button quiet disabled={!earned || !!a.busy} onClick={() => a.run(async (say) => {
            await w.write({ functionName: "withdraw", args: [BigInt(m.id)] }, (s) => say(stageText(s)));
            reload(); onDone();
            return "Withdrawn to your wallet.";
          })}>Withdraw</Button>
          <Result a={a} />
        </div>
      )}
    </Section>
  );
}

function Training({ m, isCreator, onRound }: { m: Model; isCreator: boolean; onRound: () => void }) {
  const w = useWallet();
  const a = useAction();
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const load = useCallback(async () => {
    const [j, d] = await Promise.all([vault.jobs(m.id), vault.waiting(m.id)]);
    setJobs(j); setWaiting(d);
  }, [m.id]);
  useEffect(() => { load().catch(() => setJobs([])); }, [load]);
  const running = jobs?.find((j) => j.state !== "done" && j.state !== "failed");
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => load().catch(() => {}), 5000);
    return () => clearInterval(t);
  }, [running, load]);
  const lastDone = jobs?.find((j) => j.state === "done")?.id;
  useEffect(() => { if (lastDone) onRound(); }, [lastDone, onRound]);

  const rows = waiting.reduce((s, x) => s + x.rows, 0);
  const start = () => a.run(async (say) => {
    const ts = now();
    say("Sign in your wallet…");
    const r = await vault.train(m.id, ts, await w.sign(msg.train(m.id, ts)));
    await load();
    return `Round ${r.round} started. This page updates by itself.`;
  });
  return (
    <Section title="Training" aside="The vault provides the compute, scores each member on the hidden test and records shares on-chain">
      <p className="mb-4">
        {waiting.length
          ? <>{waiting.length} member{waiting.length === 1 ? " has" : "s have"} uploaded <span className="t-num font-semibold">{rows.toLocaleString()}</span> examples for the next round.</>
          : "No data is waiting for the next round yet."}
      </p>
      {isCreator && m.open && (
        <div className="mb-6 flex flex-wrap items-center gap-4">
          <Button onClick={start} disabled={!!a.busy || !!running || waiting.length === 0}>{running ? "A round is running" : "Start a training round"}</Button>
          <span className="t-small text-muted">Free for you. One round a day.</span>
          <Result a={a} />
        </div>
      )}
      {jobs && jobs.length > 0 && (
        <ol className="flex flex-col">
          {jobs.slice(0, 8).map((j) => (
            <li key={j.id} className="mt-2 rounded-[6px] bg-paper px-4 first:mt-0 py-3">
              <button className="flex w-full flex-wrap items-baseline justify-between gap-2 text-left" aria-expanded={open === j.id} onClick={() => setOpen(open === j.id ? null : j.id)}>
                <span className="font-semibold">Round {j.round}, {j.members.length} member{j.members.length === 1 ? "" : "s"}</span>
                <span className={`t-small ${j.state === "failed" ? "text-bad" : j.state === "done" ? "text-ok" : "text-muted"}`}>
                  {JOB_STATES[j.state] ?? j.state}{j.rental?.gpu ? ` on ${j.rental.gpu}` : ""}
                  {j.result ? `, error ${j.result.base_loss.toFixed(3)} to ${j.result.new_loss.toFixed(3)}` : ""}
                </span>
              </button>
              {j.error && <p className="t-small mt-1 text-bad">{j.error}</p>}
              {j.result?.tx && <p className="t-small mt-1 text-muted">Recorded on-chain. <TxLink hash={j.result.tx} /></p>}
              {open === j.id && j.log.length > 0 && <pre className="t-small mt-2 max-h-64 overflow-auto rounded-md bg-panel p-3 text-muted"><code>{j.log.join("\n")}</code></pre>}
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

function Owners({ m, token, owners }: { m: Model; token?: Token; owners?: { account: string; shares: bigint; earned: bigint }[] }) {
  const list = (owners ?? []).filter((o) => o.shares > 0n).sort((a, b) => (b.shares > a.shares ? 1 : -1));
  return (
    <Section title="Owners" aside="Shares equal how much each member's data improved the model on the hidden test">
      {list.length === 0 ? <p className="text-muted">No owners yet. Shares are given out at the end of the first training round.</p> : (
        <table className="w-full text-left">
          <thead className="t-small text-muted"><tr><th className="py-2 font-normal">Member</th><th className="py-2 font-normal">Share</th><th className="py-2 text-right font-normal">Ready to withdraw</th></tr></thead>
          <tbody>
            {list.map((o) => (
              <tr key={o.account} className="border-t border-line">
                <td className="t-num py-2.5">{shortAddr(o.account)}</td>
                <td className="t-num py-2.5">{sharePct(o.shares, m.totalShares)}%</td>
                <td className="py-2.5 text-right"><Amount v={o.earned} token={token} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

function Rounds({ m }: { m: Model }) {
  const { data: rounds } = useLoad(() => readRounds(m.id), [m.id, m.rounds]);
  const { data: info } = useLoad(() => vault.info().catch(() => null), []);
  const [open, setOpen] = useState<number | null>(null);
  const [results, setResults] = useState<{ account: string; improvementMicro: bigint }[]>([]);
  const show = async (r: number) => {
    if (open === r) return setOpen(null);
    setOpen(r);
    setResults([...(await readRoundResults(m.id, r))]);
  };
  if (!rounds?.length) return null;
  return (
    <Section title="Rounds">
      <ol className="flex flex-col">
        {[...rounds].reverse().map((r) => (
          <li key={r.round} className="mt-2 rounded-[6px] bg-paper px-4 first:mt-0 py-3">
            <button className="flex w-full flex-wrap justify-between gap-2 text-left" aria-expanded={open === r.round} onClick={() => show(r.round)}>
              <span className="font-semibold">Round {r.round}</span>
              <span className="t-small t-num text-muted">error {(r.evalMilli / 1000).toFixed(3)}, {r.sharesMinted.toLocaleString()} shares, {new Date(Number(r.timestamp) * 1000).toLocaleDateString()}</span>
            </button>
            {open === r.round && (
              <ul className="t-small mt-2 flex flex-col gap-1">
                {results.map((x) => <li key={x.account} className="t-num flex justify-between"><span>{shortAddr(x.account)}</span><span>{x.improvementMicro.toLocaleString()} shares</span></li>)}
              </ul>
            )}
          </li>
        ))}
      </ol>
      <p className="t-small mt-3 text-muted">
        Scored and signed by vault <span className="t-num">{shortAddr(m.vault)}</span>, code <span className="t-num">{m.vaultCodeHash.slice(0, 10)}…</span>
        {info && (info.approved ? ", approved on-chain." : ". This vault is not approved on-chain right now.")}
      </p>
    </Section>
  );
}

function CreatorPanel({ m, token, onDone }: { m: Model; token?: Token; onDone: () => void }) {
  const w = useWallet();
  const test = useAction(), apps = useAction(), price = useAction(), policy = useAction(), close = useAction();
  const [testFile, setTestFile] = useState<File | null>(null);
  const [trainer, setTrainer] = useState<Trainer>();
  const [newPrice, setNewPrice] = useState("");
  const { data: testStatus, reload: reloadTest } = useLoad(() => vault.testStatus(m.id).catch(() => null), [m.id]);
  const { data: applicants, reload: reloadApps } = useLoad(() => readApplicants(m.id), [m.id, m.members]);

  const how: Trainer = trainer ?? testStatus?.trainer ?? "sft";
  const sendTest = () => test.run(async (say) => {
    const bytes = new Uint8Array(await testFile!.arrayBuffer());
    checkJsonl(bytes, LIMITS.maxTestLines, how);
    const info = await vault.info();
    const sealed = sealToVault(bytes, info.box_key);
    say("Sign in your wallet…");
    const signature = await w.sign(msg.test(m.id, await sha256Hex(sealed), how));
    say("Sending the sealed test…");
    const r = await vault.setTest(m.id, toBase64(sealed), signature, how);
    setTestFile(null); reloadTest();
    return `The vault has your hidden test (${r.questions} questions). Nobody else can read it.`;
  });
  const decide = (account: `0x${string}`, accept: boolean) => apps.run(async (say) => {
    await w.write({ functionName: "decide", args: [BigInt(m.id), account, accept] }, (s) => say(stageText(s)));
    reloadApps(); onDone();
    return accept ? `${shortAddr(account)} is now a member.` : `${shortAddr(account)} was not accepted.`;
  });

  return (
    <Section title="You created this model">
      <div className="grid gap-10 md:grid-cols-2">
        <div>
          <h3 className="font-semibold">How it learns</h3>
          <fieldset className="mb-5 mt-2 grid gap-2 sm:grid-cols-2" disabled={m.rounds > 0}>
            <legend className="sr-only">How this model learns</legend>
            {([["sft", "From examples", "Members write questions and the right answers."], ["grpo", "From rewards", "Trading calls, paid by what really happened next (GRPO)."]] as const).map(([k, t, d]) => (
              <label key={k} className={`cursor-pointer rounded-lg border p-3 ${how === k ? "border-signal bg-panel" : "border-transparent bg-paper hover:border-signal"} ${m.rounds > 0 ? "cursor-default opacity-70" : ""}`}>
                <input type="radio" name="trainer" value={k} checked={how === k} onChange={() => setTrainer(k)} className="sr-only" />
                <span className="font-medium">{t}</span><span className="t-small block text-muted">{d}</span>
              </label>
            ))}
          </fieldset>
          {m.rounds > 0 && <p className="t-small -mt-3 mb-5 text-muted">Fixed after the first round.</p>}
          <h3 className="font-semibold">Hidden test</h3>
          <p className="t-small mb-3 mt-1 text-muted">
            Members are scored by how much their data improves answers to questions only the vault can see, so nobody can game the scores.
            {how === "grpo"
              ? <> Upload 5 to 500 trades in the same format members use, taken from the newest weeks and never from their training data. The score is how far each call falls short of the best call (lower is better).</>
              : <> Upload 5 to 500 lines of <code>{`{"q": "question", "a": "right answer"}`}</code>.</>}
            {" "}It is sealed in your browser before it leaves. How it learns is set with the test.
          </p>
          <p className="t-small mb-3">{testStatus?.has_test ? `The vault holds a hidden test of ${testStatus.questions} questions. A new upload replaces it.` : "No hidden test yet. Rounds cannot start without one."}</p>
          <input type="file" accept=".jsonl,.txt,application/json" aria-label="Hidden test file" onChange={(e) => setTestFile(e.target.files?.[0] ?? null)} className="t-small mb-3 block" />
          <div className="flex flex-wrap items-center gap-4"><Button onClick={sendTest} disabled={!testFile || !!test.busy}>Seal and send</Button><Result a={test} /></div>
        </div>

        <div>
          <h3 className="font-semibold">Applications</h3>
          {!m.approval && <p className="t-small mt-1 text-muted">Anyone can join this group, so there is nothing to review.</p>}
          {m.approval && applicants?.length === 0 && <p className="t-small mt-1 text-muted">No applications waiting.</p>}
          <ul className="mt-2 flex flex-col gap-2">
            {applicants?.map((x) => (
              <li key={x.account} className="flex flex-wrap items-center justify-between gap-2 mt-2 rounded-[6px] bg-paper px-4 first:mt-0 py-2.5">
                <span><span className="t-num">{shortAddr(x.account)}</span>{x.note && <span className="t-small mt-0.5 block text-muted">{x.note}</span>}</span>
                <span className="flex gap-2">
                  <Button onClick={() => decide(x.account, true)} disabled={!!apps.busy}>Accept</Button>
                  <Button quiet onClick={() => decide(x.account, false)} disabled={!!apps.busy}>Reject</Button>
                </span>
              </li>
            ))}
          </ul>
          <Result a={apps} />
        </div>

        <div>
          <h3 className="font-semibold">Price per question</h3>
          <p className="t-small mb-3 mt-1 text-muted">Now {m.free ? "free" : <Amount v={m.queryPrice} token={token} />}. Set 0 to make it free.</p>
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="price" className="sr-only">New price in {token?.symbol}</label>
            <input id="price" className="field max-w-40" inputMode="decimal" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} placeholder={`0.01 ${token?.symbol ?? ""}`} />
            <Button quiet disabled={!newPrice || !token || !!price.busy} onClick={() => price.run(async (say) => {
              const v = parseUnits(newPrice, token!.decimals);
              await w.write({ functionName: "setPrice", args: [BigInt(m.id), v] }, (s) => say(stageText(s)));
              setNewPrice(""); onDone();
              return v === 0n ? "This model is now free." : `New price: ${formatUnits(v, token!.decimals)} ${token!.symbol}.`;
            })}>Change price</Button>
          </div>
          <Result a={price} />
        </div>

        <div>
          <h3 className="font-semibold">Who can join</h3>
          <p className="t-small mb-3 mt-1 text-muted">Now: {m.approval ? "by application" : "anyone"}.</p>
          <Button quiet disabled={!!policy.busy} onClick={() => policy.run(async (say) => {
            await w.write({ functionName: "setJoinPolicy", args: [BigInt(m.id), m.approval ? 0 : 1] }, (s) => say(stageText(s)));
            onDone();
            return m.approval ? "Anyone can join now." : "People now apply to join.";
          })}>{m.approval ? "Let anyone join" : "Require an application"}</Button>
          <Result a={policy} />
        </div>
      </div>

      {m.open && (
        <div className="mt-10 pt-5">
          <h3 className="font-semibold">Close this model</h3>
          <p className="t-small mb-3 mt-1 text-muted">Closing stops new members and training rounds for good. People can still ask it questions and owners keep earning.</p>
          <Button quiet className="border-bad text-bad" disabled={!!close.busy} onClick={() => {
            if (!confirm(`Close ${m.name} for good? No new members or rounds after this.`)) return;
            close.run(async (say) => {
              await w.write({ functionName: "closeModel", args: [BigInt(m.id)] }, (s) => say(stageText(s)));
              onDone();
              return "The model is closed.";
            });
          }}>Close model</Button>
          <Result a={close} />
        </div>
      )}
      <p className="t-small mt-6 text-muted"><Link href="/guide" className="underline underline-offset-4">How rounds and shares work</Link></p>
    </Section>
  );
}
