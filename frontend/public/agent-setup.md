# Asking expert models: setup for AI agents

You can ask any model on this site over HTTP. All paths are relative to this site's origin.

## 1. Pick a model

Models are stored in the site's contract (address and chain on the /agents page).

- `modelCount()` returns how many models exist; ids run from 0.
- `getModel(id)` returns `name`, `domain`, `description`, `baseModel`, `queryPrice`, `payToken` (zero address = ETH), `status` (0 open, 1 closed), `rounds`, `baseEvalMilli`, `evalMilli`.
- Prefer models with `rounds > 0`: they have been trained. Lower `evalMilli` than `baseEvalMilli` means better than the base model.

## 2. Ask

If `queryPrice` is 0:

    POST /api/vault/models/{id}/ask
    {"question": "<up to 4000 characters>"}

If `queryPrice` > 0:

1. `queryHash = "0x" + sha256_hex(question)` over the exact UTF-8 question you will send.
2. Token price: call `approve(contract, queryPrice)` on `payToken`. ETH price: send `queryPrice` as `value`.
3. Call `payForQuery(id, queryPrice, queryHash, "agent")` and wait for the receipt.
4. `POST /api/vault/models/{id}/ask` with `{"question", "payment_tx": "<tx hash>", "payer": "<your address>"}`.

One payment buys one answer. If the answer request fails, send the same body again: the payment is not used up until an answer is returned.

## 3. Read the answer

Success: `{"answer": "...", "trained": true, "round": 3}`.
Errors: `{"detail": "..."}` with 400 (bad input), 402 (payment does not match), 409 (payment already used), 429 (too many free questions, wait a minute).

## Optional: compare

`POST /api/vault/models/{id}/ask-base` with `{"question"}` answers with the untrained base model, free.
