// Reads from the contract and ERC-20 tokens. Writes go through the wallet (lib/wallet.tsx).
import { createPublicClient, decodeErrorResult, defineChain, erc20Abi, http, BaseError, ContractFunctionRevertedError } from "viem";
import { abi } from "./abi";
import { config, ETH } from "./config";

export const chain = defineChain({
  id: config.chainId,
  name: config.chainName,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [config.rpcUrl] } },
  blockExplorers: config.explorer ? { default: { name: "Explorer", url: config.explorer } } : undefined,
});
export const pub = createPublicClient({ chain, transport: http(config.rpcUrl) });
const C = { address: config.contract, abi } as const;

export type Model = Awaited<ReturnType<typeof readModel>>;
export type MemberStatus = "None" | "Applied" | "Member" | "Rejected";
const STATUS: MemberStatus[] = ["None", "Applied", "Member", "Rejected"];

const getModel = (id: number) => pub.readContract({ ...C, functionName: "getModel", args: [BigInt(id)] });
function toModel(id: number, m: Awaited<ReturnType<typeof getModel>>) {
  return {
    ...m,
    id,
    open: m.status === 0,
    approval: m.joinPolicy === 1,
    free: m.queryPrice === 0n,
  };
}

export async function readModel(id: number) {
  return toModel(id, await getModel(id));
}

export async function readModels() {
  const count = Number(await pub.readContract({ ...C, functionName: "modelCount" }));
  const out: ReturnType<typeof toModel>[] = [];
  for (let from = 0; from < count; from += 50) {
    const page = await pub.readContract({ ...C, functionName: "getModels", args: [BigInt(from), 50n] });
    page.forEach((m, i) => out.push(toModel(from + i, m)));
  }
  // A model closed before it was ever trained has nothing to show or pay out: leave it out of every list.
  // An untrained copy of a model that was trained under the same name is a stale duplicate: hide it too.
  const trained = new Set(out.filter((m) => m.rounds > 0).map((m) => m.name.trim().toLowerCase()));
  return out.filter((m) => m.rounds > 0 || (m.open && !trained.has(m.name.trim().toLowerCase())));
}

export async function readContributor(id: number, account: `0x${string}`) {
  const c = await pub.readContract({ ...C, functionName: "getContributor", args: [BigInt(id), account] });
  return { ...c, status: STATUS[c.status] ?? "None" };
}

export async function readOwners(id: number) {
  const accounts = await pub.readContract({ ...C, functionName: "getContributors", args: [BigInt(id)] });
  return Promise.all(accounts.map(async (account) => {
    const [c, earned] = await Promise.all([
      readContributor(id, account),
      pub.readContract({ ...C, functionName: "earningsOf", args: [BigInt(id), account] }),
    ]);
    return { account, shares: c.shares, earned };
  }));
}

export async function readApplicants(id: number) {
  const accounts = await pub.readContract({ ...C, functionName: "getApplicants", args: [BigInt(id)] });
  // shortcut: reads Applied events from block 0; on a long chain with a strict RPC, start from the deploy block.
  const logs = await pub.getContractEvents({ ...C, eventName: "Applied", args: { modelId: BigInt(id) }, fromBlock: 0n }).catch(() => []);
  const notes = new Map(logs.map((l) => [l.args.account!.toLowerCase(), l.args.note ?? ""]));
  const rows = await Promise.all(accounts.map(async (account) => ({ account, note: notes.get(account.toLowerCase()) ?? "", ...(await readContributor(id, account)) })));
  return rows.filter((r) => r.status === "Applied");
}

export const readRounds = (id: number) => pub.readContract({ ...C, functionName: "getRounds", args: [BigInt(id)] });
export const readRoundResults = (id: number, round: number) => pub.readContract({ ...C, functionName: "getRoundResults", args: [BigInt(id), round] });
export const readEarnings = (id: number, account: `0x${string}`) => pub.readContract({ ...C, functionName: "earningsOf", args: [BigInt(id), account] });
export const readPlatformFees = (token: `0x${string}`) => pub.readContract({ ...C, functionName: "platformFees", args: [token] });

const tokens = new Map<string, Promise<{ symbol: string; decimals: number }>>();
/** Symbol and decimals of a pay token. The zero address is ETH. */
export function tokenInfo(address: `0x${string}`) {
  const key = address.toLowerCase();
  if (key === ETH) return Promise.resolve({ symbol: "ETH", decimals: 18 });
  if (!tokens.has(key)) {
    tokens.set(key, Promise.all([
      pub.readContract({ address, abi: erc20Abi, functionName: "symbol" }),
      pub.readContract({ address, abi: erc20Abi, functionName: "decimals" }),
    ]).then(([symbol, decimals]) => ({ symbol, decimals })));
  }
  return tokens.get(key)!;
}

const ERROR_TEXT: Record<string, string> = {
  AlreadyApplied: "This wallet has already joined or applied to this group.",
  BadField: "A field is empty or too long.",
  BadSignature: "The vault's signature did not check out.",
  DuplicateContributor: "A member appears twice in the round results.",
  ImprovementOutOfRange: "A score is out of range.",
  ModelClosedErr: "This model is closed.",
  ModelFull: "This group is full.",
  NoSuchModel: "There is no model with this number.",
  NotAllowed: "This model is free: ask without paying.",
  NotPending: "This wallet has no application waiting.",
  NothingToWithdraw: "There is nothing to withdraw yet.",
  OnlyCreator: "Only the model's creator can do this.",
  PaymentTooLow: "The payment is below the model's price.",
  TokenNotAllowed: "This payment token is not allowed.",
  TooManyApplicants: "This group has too many applications waiting.",
  TransferFailed: "The transfer failed.",
  UnexpectedRound: "The round number is out of order.",
  UnknownContributor: "A scored account is not a member.",
  VaultNotApproved: "The vault is not approved on-chain.",
  WrongPayment: "The amount sent does not match the price.",
};

/** A sentence a person can act on, from any wallet, RPC or contract error. */
export function explain(e: unknown): string {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    const name = revert?.data?.errorName ?? (revert?.raw ? safeDecode(revert.raw) : undefined);
    if (name && ERROR_TEXT[name]) return ERROR_TEXT[name];
    if (/rejected|denied/i.test(e.message)) return "You cancelled the request in your wallet.";
    if (/insufficient funds/i.test(e.message)) return "This wallet does not have enough funds for the amount and the fee.";
    return e.shortMessage;
  }
  return e instanceof Error ? e.message : String(e);
}
function safeDecode(raw: `0x${string}`) {
  try { return decodeErrorResult({ abi, data: raw }).errorName; } catch { return undefined; }
}

export const txUrl = (hash: string) => (config.explorer ? `${config.explorer.replace(/\/$/, "")}/tx/${hash}` : "");
export const addressUrl = (a: string) => (config.explorer ? `${config.explorer.replace(/\/$/, "")}/address/${a}` : "");
