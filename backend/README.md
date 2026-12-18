# Collegium backend

Groups train expert models together; members own shares by how much their data improved the model on a hidden test;
every paid question pays 95% to owners by share, 5% to the platform. Identity is a wallet; every write is a signed message.

```
contracts/  Collegium.sol (Hardhat 3): models, membership, shares, payments, withdraw
api/        src/server.mjs  vault HTTP API at /api/vault   (Node 24, viem, node:sqlite)
            src/worker.mjs  takes queued rounds, runs them (here, on a rented vast.ai GPU, or on River/Tinker), signs (EIP-712), submits on-chain
            src/vast.mjs    rents one GPU per round over the vast.ai API and destroys it afterwards
worker/     train.py  LoRA training + Shapley scoring   grpo.py  reward training for trading calls     serve.py  inference server (127.0.0.1 only)
            remote.py same round on River or Tinker for the bigger models (`python remote.py --self-test` checks it offline)
```

## Run

```
cd contracts && npm i && npx hardhat test
cd ../api && npm i && npm test
python -m venv C:\venv\comodel && C:\venv\comodel\Scripts\pip install -r ../worker/requirements.txt
E2E_PYTHON=C:\venv\comodel\Scripts\python.exe node test/e2e.mjs     # full flow on a local chain, real training on CPU
```
On Windows keep the venv at a short path: deep paths break torch's DLL loading.

Production: deploy with `VAULT_ADDRESS=.. CODE_HASH=.. npx hardhat run scripts/deploy.ts --network live`, copy
`api/.env.example` to `.env`, then run three processes: `python worker/serve.py`, `npm start`, `npm run worker` (api/).

## API (`/api/vault`)

`<where>` = `model <id> on contract <contract lowercase> (chain <chainId>)`. All signatures are `personal_sign`.

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/info` | – | vault, `box_key`, code hash, approved on-chain?, bases, LoRA settings, attestation |
| GET | `/bases/check?id=owner/model` | – | asks Hugging Face every time → `{ok, id, reason, params, model_type, license}`; `ok` = text-generation and ≤ MAX_BASE_PARAMS |
| GET | `/models/:id/data` | – | `{waiting: [{account, rows, sha256, uploaded_at}]}`; with `?account=` → `{waiting: {...} \| null}` |
| POST | `/models/:id/data?account=&signature=` | member signs `<prefix>: upload training data for <where>. File sha256 <hex>` | body = .jsonl `{"q","a"}`, 5–20,000 lines, ≤16 MB → `{rows}`; replaces your earlier waiting file |
| DELETE | `/models/:id/data?account=&ts=&signature=` | `<prefix>: delete my waiting training data for <where> at <ts>` | ts within 5 min, single use |
| POST | `/models/:id/test` | creator signs `<prefix>: set the hidden test set of <where>. Sealed file sha256 <hex of sealed bytes>` | body `{sealed: base64, signature}`; sealed = ephemeralPk ‖ nacl.box(jsonl), nonce = blake2b-192(ephemeralPk ‖ box_key); 5–500 lines → `{questions}` |
| GET | `/models/:id/test` | – | `{has_test, questions}` (never the test itself) |
| GET | `/models/:id/jobs` | – | newest first: `{id, model_id, round, state, members[], created, updated, error, rental, result, log[]}`; `rental` = `{provider, gpu, dph, instance_id, seconds, cost_usd}` or null; `result` = `{base_loss, new_loss, excluded[], improvement:{account: Shapley}, tx, gpu, seconds, cost_usd}`; state = queued, preparing, renting, training, recording, done, failed |
| POST | `/models/:id/train` | creator, body `{ts, signature}` of `<prefix>: start a training round of <where> at <ts>` | needs a hidden test and waiting data; one round a day |
| POST | `/models/:id/ask` | free, or `payment_tx` + `payer` | `{question ≤4000 chars, payment_tx?, payer?, compare?}`; payment = `QueryPaid` with `queryHash = sha256(question)`; one payment, one answer |
| POST | `/models/:id/ask-base` | – | the untouched open model, always free → `{answer, base_model}` |
| POST | `/api/careers` | – | `{role, name, email, location, availability, links, about}`; `website` is a honeypot |

Errors are `{"detail": "...", "error": "..."}` with a 4xx/5xx status (the reference frontend reads `detail`; careers reads `error`).

Paid question from an agent: `payForQuery(id, queryPrice, 0x<sha256(question)>, "agent")` (send value for ETH models,
approve the token first otherwise), then `POST /models/:id/ask` with the tx hash.

## How a round is scored

`train.py` measures hidden-test loss of the previous model (`prev`) and trains on every coalition of members it needs,
with the same seed each time. Each member's Shapley value is their average marginal drop in loss: exact over all
coalitions when `2^n - 1 ≤ SHAPLEY_BUDGET` (default 32, so up to 5 members), Monte-Carlo permutations otherwise. The
round mints `(prev - full) × 10⁶` shares, split by positive Shapley values. Data that does not help earns nothing.

## Two ways a model learns

The creator picks one when sealing the hidden test (`POST /models/:id/test` with `trainer`, also in the signed message);
it is fixed after the first round. `GET /models/:id/test` returns it.

- `sft` (default): members upload `{"q": question, "a": right answer}`; error = hidden-test loss.
- `grpo`: members upload trades, `{"q": what the market looked like, "a": "LONG|SHORT|FLAT. Next 4h: +2.10%, funding -0.0030%."}`.
  The model never sees the answers: for each moment it makes several calls, each paid what a 1x position earned over the
  next 4h after 0.09% fees and funding, and calls above the group average are reinforced (`worker/grpo.py`).
  Error = average shortfall from the best call on the hidden test, in % per decision. Uploads and the hidden test must use
  this format; data uploaded before a switch to `grpo` is refused when the round starts. Run `python worker/grpo.py` to
  self-check the reward. `E2E_TRAINER=grpo node test/e2e.mjs` runs the whole flow with it.

## Where a round trains

- Base with `via` in `/info` bases (River, Tinker): `worker/remote.py` trains and scores on the provider; answers come from the
  provider too. Set `RIVER_API_KEY` / `TINKER_API_KEY` on the vault and `pip install -r worker/requirements-remote.txt`.
  Only `sft` rounds; the adapter stays at the provider and `remote.json` (its paths) is what the chain's `adapterHash` covers.
- Otherwise, with `VAST_API_KEY` + `VAST_SSH_KEY` set: the worker rents the cheapest one-GPU offer under `VAST_MAX_DPH`,
  copies the round folder (decrypted data, hidden test, worker code) over SSH, trains there, copies `out/` back and destroys
  the machine (also on failure, and on worker restart for a machine a crash left behind). The job shows `rental` and cost.
- Otherwise: on this machine.

## Known limits

- Single API instance: rate limits are in memory; the job queue is the SQLite table.
- No hardware attestation: `/info` reports `mode: local`. The contract trusts whichever vault key the owner approved.
- A rented GPU sees members' data in plain text while it trains (the same trust as the provider for River/Tinker).
- River and Tinker code follows their docs but has not run against a live account yet; check the first round on each.
- Not built: the stats indexer (the frontend can read the chain).
