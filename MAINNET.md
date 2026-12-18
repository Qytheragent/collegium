# Deploy Collegium to Robinhood Chain

Order: **testnet first (46630), then mainnet (4663).** The steps are identical; only the RPC, chain ID and token addresses differ.

| | Testnet | Mainnet |
|---|---|---|
| Chain ID | 46630 | 4663 |
| Public RPC | see the Robinhood Chain docs | https://rpc.mainnet.chain.robinhood.com |
| Explorer | https://explorer.testnet.chain.robinhood.com | https://robinhoodchain.blockscout.com |
| Gas | ETH | ETH |

Public RPCs are rate limited. For production, use an RPC from a provider (Alchemy, Goldsky, QuickNode, etc.).

> **Key rule:** every private key is generated and kept on your own machine. Never paste one into a chat, a repo, or an `.env` file that gets committed.

---

## 0. What you need

1. **Deployer wallet.** This wallet becomes the contract *owner*: it approves vaults, manages tokens and withdraws the 5% fee. Use a hardware wallet or a separate wallet, funded with enough ETH for gas.
2. **Vault server.** One server for the API, worker and inference.
   - Node 24 and Python 3.11+ with `backend/worker/requirements.txt` installed.
   - A GPU is strongly recommended; training on CPU is very slow.
   - Persistent disk for `DATA_DIR`, with regular backups.
3. **Stablecoin address.** Find it on the explorer, then check it against the issuer's official source (for example Circle's official address list for USDC). **Never use an address from a post, chat or random site.** The deploy script rejects addresses with no contract, but it cannot tell whether a token is genuine.
4. **Frontend hosting.** Vercel, or the same server.

## 1. Create the vault keys (on the vault server)

```powershell
cd backend/api
node -e "const {generatePrivateKey,privateKeyToAddress}=require('viem/accounts');const k=generatePrivateKey();console.log('VAULT_PRIVATE_KEY='+k);console.log('VAULT_ADDRESS='+privateKeyToAddress(k))"
node -e "const c=require('crypto');console.log('DATA_KEY='+c.randomBytes(32).toString('hex'));console.log('BOX_SECRET_KEY='+c.randomBytes(32).toString('hex'))"
```

- **`VAULT_PRIVATE_KEY`** signs training results and pays gas for `submitRound`. Fund its address with a little ETH.
- **`DATA_KEY` and `BOX_SECRET_KEY`:** **if they are lost, every uploaded dataset and hidden test can never be opened again.** Keep them in a secret manager, with a backup somewhere else.
- The API refuses to start while it still uses the local test keys.

`CODE_HASH` is the fingerprint of the worker code the contract trusts. Build it from the worker files that actually run on the server:

```powershell
node -e "const {keccak256,concat}=require('viem');const fs=require('fs');const f=['common.py','grpo.py','remote.py','serve.py','train.py'].map(n=>fs.readFileSync('../worker/'+n));console.log('CODE_HASH='+keccak256(concat(f)))"
```

If the worker code changes later, the owner calls `approveVault` again with the new hash.

## 2. Deploy the contract (on your machine)

```powershell
cd backend/contracts
npx hardhat keystore set RPC_URL
npx hardhat keystore set DEPLOYER_KEY
```

The Hardhat keystore stores both encrypted with your password, so no key is written to a file.

```powershell
$env:VAULT_ADDRESS="0x..."; $env:CODE_HASH="0x..."; $env:USD_TOKEN="0x...stablecoin"; $env:EXPECT_CHAIN_ID="46630"
npx hardhat run scripts/deploy.ts --network live
```

The script automatically:
- refuses to run if the RPC turns out to be another chain (`EXPECT_CHAIN_ID`);
- rejects tokens that have no contract;
- rejects `MOCK_USD` outside the local chain;
- prints the deployer balance before deploying.

The result is written to `backend/contracts/deployment.json`.

Optional: verify the contract source on Blockscout so users can read it.

## 3. Run the vault (on the vault server)

Copy `backend/api/.env.example` to `.env`, then fill in:
- `RPC_URL`, `CHAIN_ID`
- `CONTRACT` from `deployment.json`
- `VAULT_PRIVATE_KEY`, `CODE_HASH`, `DATA_KEY`, `BOX_SECRET_KEY`
- `PYTHON` (a Python that has torch)
- `CORS_ORIGIN` = the frontend domain

Make sure `ABI_PATH` points to the compiled artifact. Then run three processes, each under a process manager (pm2, systemd, etc.) so they restart automatically:

```powershell
npm start
```
```powershell
npm run worker
```
```powershell
python ../worker/serve.py
```

The API must be reached over HTTPS (a reverse proxy such as Caddy or Nginx). Never expose the inference port (`INFER_URL`) to the internet.

## 4. Frontend

Copy `frontend/.env.production.example` to `frontend/.env.production.local`, then fill in:
- `NEXT_PUBLIC_CONTRACT` and `NEXT_PUBLIC_USD_TOKEN` from `deployment.json`
- `VAULT_URL` = the HTTPS address of the vault API

For testnet, change the chain ID, RPC and explorer. Then:

```powershell
npm run build
```
```powershell
npm start
```

Dev accounts never appear on any chain other than the local one.

## 5. Checks before announcing

- [ ] Create a model from a normal wallet, send a hidden test, accept one member, upload data.
- [ ] Run one training round and see the result recorded on the explorer.
- [ ] Ask a paid model (USD and ETH), then check `earningsOf` and withdraw.
- [ ] The owner can withdraw platform fees (`withdrawPlatformFees`).
- [ ] Restore the `DATA_DIR` backup and keys on another server, and confirm the data still opens.
- [ ] The contract has not been audited. **Get an audit before holding large amounts of other people's money.**

Once everything works on testnet, repeat steps 1–4 with mainnet values (`EXPECT_CHAIN_ID=4663`). Create a new vault key and contract for mainnet.
