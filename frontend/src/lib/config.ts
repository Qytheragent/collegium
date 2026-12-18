// Public settings, inlined at build time. See .env.example.
const env = (v: string | undefined, fallback: string) => (v && v.trim() ? v.trim() : fallback);

export const config = {
  name: env(process.env.NEXT_PUBLIC_SITE_NAME, "Collegium"),
  chainId: Number(env(process.env.NEXT_PUBLIC_CHAIN_ID, "31337")),
  chainName: env(process.env.NEXT_PUBLIC_CHAIN_NAME, "Local chain"),
  rpcUrl: env(process.env.NEXT_PUBLIC_RPC_URL, "http://127.0.0.1:8545"),
  explorer: env(process.env.NEXT_PUBLIC_EXPLORER_URL, ""),
  contract: env(process.env.NEXT_PUBLIC_CONTRACT, "0x0000000000000000000000000000000000000000") as `0x${string}`,
  signPrefix: env(process.env.NEXT_PUBLIC_SIGN_PREFIX, "Collegium"),
  usdToken: env(process.env.NEXT_PUBLIC_USD_TOKEN, "") as `0x${string}` | "",
  token: env(process.env.NEXT_PUBLIC_TOKEN_ADDRESS, "") as `0x${string}` | "",
  tokenSymbol: env(process.env.NEXT_PUBLIC_TOKEN_SYMBOL, "CGIUM"),
  social: env(process.env.NEXT_PUBLIC_X_URL, ""),
  email: env(process.env.NEXT_PUBLIC_CONTACT_EMAIL, ""),
  // From cloud.reown.com. Public by design; without it the WalletConnect option is hidden.
  walletConnectId: env(process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID, ""),
  // Local testing only: comma-separated private keys of the chain's public dev accounts. Never set on a real network.
  // Ignored on any chain but the local one, so a copied .env cannot expose them on mainnet.
  devKeys: (process.env.NEXT_PUBLIC_CHAIN_ID ?? "31337").trim() === "31337"
    ? (env(process.env.NEXT_PUBLIC_DEV_WALLET_KEYS, "").split(",").filter(Boolean) as `0x${string}`[])
    : [],
};

export const DEAD = "0x000000000000000000000000000000000000dEaD" as const;
export const ETH = "0x0000000000000000000000000000000000000000" as const;
