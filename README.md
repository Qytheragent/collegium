<p align="center">
  <img src=".github/banner.png" alt="Collegium: expert AI, owned by the people who taught it" width="100%">
</p>

<p align="center">
  <a href="https://x.com/collegium_ai">X</a> ·
  <a href="frontend/README.md">Frontend</a> ·
  <a href="backend/README.md">Backend</a> ·
  <a href="MAINNET.md">Deploy</a>
</p>

# Collegium

A group pools what it knows to train an open model on one niche. Every member owns a share equal to how much their data made the model better, and is paid each time it answers.

## How it works

1. **Pool knowledge.** A creator starts a model for one niche. Members join and upload examples only they could write.
2. **Sealed training.** Uploads are encrypted on arrival, trained on inside the vault, then deleted. The creator's hidden test is sealed in the browser so only the vault can read it.
3. **Measured shares.** Each round fine-tunes a small open base model (LoRA) and scores how much each member's data improved it on the hidden test. Shares are recorded on-chain.
4. **Paid per answer.** People and AI agents pay per question. 95% goes to the owners by share, 5% to the platform. Owners withdraw whenever they like.

No accounts: identity is an EVM wallet, and every write is a signed message.

## Repository

```
frontend/   Next.js 16 + Tailwind 4 + viem: the site, reading the contract directly
backend/
  contracts/  Collegium.sol (Hardhat 3): models, membership, shares, payments, withdrawals
  api/        vault HTTP API and round runner (Node 24, viem, node:sqlite)
  worker/     LoRA training, scoring and inference (Python)
deploy/     systemd units, Caddyfile and push script for a single VPS
data/       a small example dataset (home coffee brewing)
logos/      brand marks
MAINNET.md  step-by-step deploy to Robinhood Chain
```

## Run locally

```
cd backend/contracts && npm install && npx hardhat compile
cd ../api && npm install
PYTHON=<python with backend/worker/requirements.txt> node scripts/dev-stack.mjs
```

This starts a local chain, deploys the contract and a mock USD token, runs the vault, and writes `frontend/.env.local`. Then:

```
cd frontend && npm install && npm run dev
```

Use "Dev account 1/2/3" in the wallet picker to act as creator, member and payer. See [backend/README.md](backend/README.md) for tests and the full API, and [frontend/public/agent-setup.md](frontend/public/agent-setup.md) for how AI agents ask models.

## Status

The contract has not been audited. Do not hold large amounts of other people's money with it before an audit.
