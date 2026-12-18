# Collegium frontend

Next.js 16 (App Router) + Tailwind 4 + viem. Talks to the contract directly and to the vault API through same-origin rewrites (`/api/vault/*`, `/api/careers` → `VAULT_URL`).

## Run locally against the full stack

```
cd ../backend/api
PYTHON=<python with worker/requirements.txt> node scripts/dev-stack.mjs   # chain :18545, vault :18787, inference :18788
```

That deploys the contract and a mock USD token, approves the vault, and writes `frontend/.env.local` with dev wallet keys (hardhat's public test accounts, local chain only). Then:

```
npm install
npm run dev
```

Use "Dev account 1/2/3" in the wallet picker to act as creator, member and payer.

## Production settings

See `src/lib/config.ts`. Set `NEXT_PUBLIC_CHAIN_ID`, `NEXT_PUBLIC_CHAIN_NAME`, `NEXT_PUBLIC_RPC_URL`, `NEXT_PUBLIC_EXPLORER_URL`, `NEXT_PUBLIC_CONTRACT`, `NEXT_PUBLIC_USD_TOKEN`, `NEXT_PUBLIC_SIGN_PREFIX` (must match the vault's `SIGN_PREFIX`) and `VAULT_URL`. Never set `NEXT_PUBLIC_DEV_WALLET_KEYS` outside a local chain.

## Scripts

- `npm test`: unit tests for the shared helpers, including sealing a hidden test and opening it with the backend's own code.
- `npm run sync-abi`: regenerate `src/lib/abi.ts` after changing the contract.
- `npm run build`: production build.
