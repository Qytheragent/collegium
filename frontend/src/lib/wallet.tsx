"use client";
// Wallet connection: any injected wallet announced over EIP-6963, WalletConnect for phone wallets, plus dev accounts on a local chain.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createWalletClient, custom, erc20Abi, http, numberToHex, type EIP1193Provider, type WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { abi } from "./abi";
import { chain, pub } from "./chain";
import { config, ETH } from "./config";

type Option = { id: string; name: string; icon?: string; provider?: EIP1193Provider; devKey?: `0x${string}`; wc?: true };
type WcProvider = EIP1193Provider & { session?: unknown; connect: () => Promise<void>; disconnect: () => Promise<void> };

// Loaded only when someone picks WalletConnect, so other visitors never download it.
async function initWalletConnect(): Promise<WcProvider> {
  const { EthereumProvider } = await import("@walletconnect/ethereum-provider");
  return (await EthereumProvider.init({
    projectId: config.walletConnectId,
    optionalChains: [config.chainId],
    rpcMap: { [config.chainId]: config.rpcUrl },
    showQrModal: true,
    metadata: { name: config.name, description: "Expert AI, owned by the people who taught it.", url: location.origin, icons: [`${location.origin}/favicon.ico`] },
  })) as unknown as WcProvider;
}
type Stage = "wallet" | "chain";
type WriteArgs = { functionName: string; args: readonly unknown[]; value?: bigint };

type Wallet = {
  address: `0x${string}` | null;
  options: Option[];
  choosing: boolean;
  setChoosing: (v: boolean) => void;
  connect: (id: string) => Promise<void>;
  disconnect: () => void;
  /** Opens the wallet picker when not connected; resolves to the address, or null if the person closes it. */
  requireAddress: () => Promise<`0x${string}` | null>;
  sign: (message: string) => Promise<`0x${string}`>;
  write: (w: WriteArgs, onStage?: (s: Stage) => void) => Promise<`0x${string}`>;
  approveIfNeeded: (token: `0x${string}`, amount: bigint, onStage?: (s: Stage) => void) => Promise<void>;
};

const Ctx = createContext<Wallet | null>(null);
export const useWallet = () => useContext(Ctx)!;
const LAST = "collegium_wallet";

export function WalletProvider({ children }: { children: ReactNode }) {
  const [injected, setInjected] = useState<Option[]>([]);
  const [client, setClient] = useState<WalletClient | null>(null);
  const [address, setAddress] = useState<`0x${string}` | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [waiter, setWaiter] = useState<((a: `0x${string}` | null) => void) | null>(null);
  const wcRef = useRef<WcProvider | null>(null);
  const getWc = useCallback(async () => (wcRef.current ??= await initWalletConnect()), []);

  // EIP-6963: wallets announce themselves; window.ethereum is the fallback for older wallets.
  useEffect(() => {
    const seen = new Map<string, Option>();
    const onAnnounce = (e: Event) => {
      const { info, provider } = (e as CustomEvent).detail;
      seen.set(info.rdns, { id: info.rdns, name: info.name, icon: info.icon, provider });
      setInjected([...seen.values()]);
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    const t = setTimeout(() => {
      const eth = (window as unknown as { ethereum?: EIP1193Provider }).ethereum;
      if (!seen.size && eth) setInjected([{ id: "injected", name: "Browser wallet", provider: eth }]);
    }, 400);
    return () => { window.removeEventListener("eip6963:announceProvider", onAnnounce); clearTimeout(t); };
  }, []);

  const devOptions = useMemo<Option[]>(() => config.devKeys.map((k, i) => {
    const a = privateKeyToAccount(k).address;
    return { id: `dev:${i}`, name: `Dev account ${i + 1} (${a.slice(0, 6)}…${a.slice(-4)})`, devKey: k };
  }), []);
  const options = useMemo<Option[]>(() => [
    ...injected,
    ...(config.walletConnectId ? [{ id: "walletconnect", name: "WalletConnect (phone wallet)", wc: true as const }] : []),
    ...devOptions,
  ], [injected, devOptions]);

  const ensureChain = useCallback(async (provider: EIP1193Provider) => {
    const current = Number(await provider.request({ method: "eth_chainId" }));
    if (current === config.chainId) return;
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: numberToHex(config.chainId) }] });
    } catch (e) {
      if ((e as { code?: number }).code !== 4902) throw e;
      await provider.request({ method: "wallet_addEthereumChain", params: [{
        chainId: numberToHex(config.chainId), chainName: config.chainName, rpcUrls: [config.rpcUrl],
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        blockExplorerUrls: config.explorer ? [config.explorer] : undefined,
      }] });
    }
  }, []);

  const connect = useCallback(async (id: string) => {
    const o = options.find((x) => x.id === id);
    if (!o) throw new Error("That wallet is not available.");
    let next: `0x${string}`;
    if (o.devKey) {
      const account = privateKeyToAccount(o.devKey);
      setClient(createWalletClient({ chain, account, transport: http(config.rpcUrl) }));
      next = account.address;
    } else {
      let provider = o.provider!;
      if (o.wc) {
        const wc = await getWc();
        if (!wc.session) await wc.connect(); // shows the QR code on a computer, opens the wallet app on a phone
        provider = wc;
      }
      const [a] = (await provider.request({ method: "eth_requestAccounts" })) as `0x${string}`[];
      await ensureChain(provider);
      setClient(createWalletClient({ chain, account: a, transport: custom(provider) }));
      next = a;
    }
    setAddress(next);
    localStorage.setItem(LAST, id);
    setChoosing(false);
    waiter?.(next);
    setWaiter(null);
  }, [options, ensureChain, waiter, getWc]);

  const disconnect = useCallback(() => {
    if (localStorage.getItem(LAST) === "walletconnect") wcRef.current?.disconnect().catch(() => {});
    setClient(null); setAddress(null); localStorage.removeItem(LAST);
  }, []);

  // Reconnect quietly to the last wallet, and follow account switches made inside the wallet.
  useEffect(() => {
    const last = localStorage.getItem(LAST);
    const o = options.find((x) => x.id === last);
    if (!o || address) return;
    if (o.devKey) { connect(o.id).catch(() => {}); return; }
    if (o.wc) { getWc().then((wc) => { if (wc.session) connect(o.id).catch(() => {}); }).catch(() => {}); return; }
    o.provider!.request({ method: "eth_accounts" }).then((acc) => { if ((acc as string[]).length) connect(o.id).catch(() => {}); });
  }, [options, address, connect, getWc]);
  useEffect(() => {
    const o = options.find((x) => x.id === localStorage.getItem(LAST));
    const p = (o?.wc ? wcRef.current : o?.provider) as (EIP1193Provider & { removeListener?: (e: string, f: (...a: never[]) => void) => void }) | undefined;
    if (!p?.on) return;
    const onAccounts = (acc: string[]) => (acc.length ? connect(o!.id).catch(() => {}) : disconnect());
    p.on("accountsChanged", onAccounts as never);
    return () => p.removeListener?.("accountsChanged", onAccounts as never);
  }, [options, address, connect, disconnect]);

  const need = useCallback(() => {
    if (!client || !address) throw new Error("Connect a wallet first.");
    return { client, address };
  }, [client, address]);

  const requireAddress = useCallback(() => {
    if (address) return Promise.resolve(address);
    setChoosing(true);
    return new Promise<`0x${string}` | null>((resolve) => setWaiter(() => resolve));
  }, [address]);

  const closePicker = useCallback((v: boolean) => {
    setChoosing(v);
    if (!v) { waiter?.(null); setWaiter(null); }
  }, [waiter]);

  const sign = useCallback(async (message: string) => {
    const { client, address } = need();
    return client.signMessage({ account: client.account ?? address, message });
  }, [need]);

  const write = useCallback(async (w: WriteArgs, onStage?: (s: Stage) => void) => {
    const { client, address } = need();
    onStage?.("wallet");
    const hash = await client.writeContract({
      address: config.contract, abi, functionName: w.functionName as never, args: w.args as never, value: w.value,
      account: client.account ?? address, chain,
    } as never);
    onStage?.("chain");
    const r = await pub.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error("The transaction failed on-chain.");
    return hash;
  }, [need]);

  const approveIfNeeded = useCallback(async (token: `0x${string}`, amount: bigint, onStage?: (s: Stage) => void) => {
    if (token.toLowerCase() === ETH) return;
    const { client, address } = need();
    const allowance = await pub.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [address, config.contract] });
    if (allowance >= amount) return;
    onStage?.("wallet");
    const hash = await client.writeContract({ address: token, abi: erc20Abi, functionName: "approve", args: [config.contract, amount], account: client.account ?? address, chain });
    onStage?.("chain");
    await pub.waitForTransactionReceipt({ hash });
  }, [need]);

  const value = useMemo<Wallet>(() => ({
    address, options, choosing, setChoosing: closePicker, connect, disconnect, requireAddress, sign, write, approveIfNeeded,
  }), [address, options, choosing, closePicker, connect, disconnect, requireAddress, sign, write, approveIfNeeded]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
