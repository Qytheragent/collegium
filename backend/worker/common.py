"""Prompt formatting shared by training and inference, so both see the exact same text."""
import itertools
import json
import math
import os
import random

SHAPLEY_BUDGET = int(os.environ.get("SHAPLEY_BUDGET", "32"))


def log(*a):
    print(*a, flush=True)

# Appended to the question for models trained from rewards, in training and when answering, so both see the same prompt.
RL_HINT = "\n\nAnswer with one word first: LONG, SHORT or FLAT."


def load_jsonl(path):
    with open(path, encoding="utf-8-sig") as f:
        return [json.loads(line) for line in f if line.strip()]


def prompt_text(tok, question):
    msgs = [{"role": "user", "content": question}]
    try:  # Qwen3: answer directly, no <think> block
        return tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True, enable_thinking=False)
    except TypeError:
        return tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)


def encode(tok, q, a, max_len=512):
    """Token ids and labels; only the answer (plus EOS) is scored."""
    p = tok(prompt_text(tok, q), add_special_tokens=False)["input_ids"]
    ans = tok(a, add_special_tokens=False)["input_ids"] + [tok.eos_token_id]
    ids = (p + ans)[:max_len]
    labels = ([-100] * len(p) + ans)[:max_len]
    return ids, labels


def shapley_round(accounts, prev_loss, train_eval, seed):
    """Trains coalitions of members and returns (full_loss, {account: Shapley value}, model trained on everyone).
    train_eval(frozenset of accounts) -> (loss, model). Used by train.py and remote.py, which trains on a provider's GPUs."""
    n = len(accounts)
    losses, full_model = {frozenset(): prev_loss}, None

    def loss(coalition):
        nonlocal full_model
        if coalition not in losses:
            losses[coalition], m = train_eval(coalition)
            if len(coalition) == n:
                full_model = m
            log(f"trained {len(losses) - 1} coalition(s): {len(coalition)} member(s) -> error {losses[coalition]:.3f}")
        return losses[coalition]

    full_loss = loss(frozenset(accounts))
    value = lambda c: prev_loss - loss(c)  # noqa: E731
    shapley = dict.fromkeys(accounts, 0.0)
    if 2 ** n - 1 <= SHAPLEY_BUDGET:
        for a in accounts:
            others = [b for b in accounts if b != a]
            for k in range(n):
                w = math.factorial(k) * math.factorial(n - k - 1) / math.factorial(n)
                for s in itertools.combinations(others, k):
                    s = frozenset(s)
                    shapley[a] += w * (value(s | {a}) - value(s))
        log("exact Shapley values")
    else:
        rng, perms = random.Random(seed), 0
        while (len(losses) - 1 < SHAPLEY_BUDGET or perms == 0) and perms < 1000:
            order, s = rng.sample(accounts, n), frozenset()
            for a in order:
                shapley[a] += value(s | {a}) - value(s)
                s = s | {a}
            perms += 1
        shapley = {a: v / perms for a, v in shapley.items()}
        log(f"Monte-Carlo Shapley over {perms} permutation(s)")
    return full_loss, shapley, full_model
