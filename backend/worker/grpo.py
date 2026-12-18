"""Reward-based training (GRPO) for trading-call models.

Each example is one market moment and what really happened next:
  {"q": "<what the market looked like before the trade>", "a": "LONG|SHORT|FLAT. Next 4h: +2.10%, funding -0.0030%."}
The model is never shown the answer. It chooses among LONG, SHORT and FLAT; for each moment it samples GROUP calls, each call is paid what a 1x position would
have earned over the next 4 hours, and calls that beat the group's average become more likely (group-relative advantage).

Error on the hidden test (lower is better, 0 is perfect): the average of (best possible reward - reward of the model's
call), in percent per decision. It is what the contract records, so shares follow how much a member's data raised profit.
"""
import math
import os
import random
import re

import torch

from common import RL_HINT, prompt_text

FEE = 0.09  # percent, round trip
GROUP = int(os.environ.get("GRPO_GROUP", "4"))
LR = float(os.environ.get("GRPO_LR", "5e-4"))
# Reward training needs more passes than example training: each pass gives one sampled signal per moment.
EPOCHS = int(os.environ.get("GRPO_EPOCHS", "8"))
CALLS = ("LONG", "SHORT", "FLAT")
UNCLEAR = -1.0  # an answer that is not a clear call
ANSWER = re.compile(r"^(LONG|SHORT|FLAT)\. Next 4h: ([+-]?\d+(?:\.\d+)?)%, funding ([+-]?\d+(?:\.\d+)?)%\.?$")
CALL = re.compile(r"^\W*(LONG|SHORT|FLAT)\b", re.I)


def outcome(a):
    """(move %, funding %) from an answer line; raises ValueError if the line is not in the format."""
    m = ANSWER.match(a.strip())
    if not m:
        raise ValueError(f"not a trading answer: {a[:80]!r}")
    return float(m.group(2)), float(m.group(3))


def reward(call, move, funding, training=False):
    """Percent earned by a 1x position over the next 4h, after fees; funding is what longs paid shorts."""
    if call == "LONG":
        return move - FEE - funding
    if call == "SHORT":
        return -move - FEE + funding
    if call == "FLAT":
        # In training only: sitting out a big move costs a little, so never trading is not a safe place to hide.
        return -0.05 * max(0.0, abs(move) - 1.0) if training else 0.0
    return UNCLEAR


def parse_call(text):
    m = CALL.match(text)
    return m.group(1).upper() if m else None


def prompt_ids(tok, q):
    return tok(prompt_text(tok, q + RL_HINT), add_special_tokens=False)["input_ids"]


def call_scores(model, tok, q):
    """Log-likelihood the model gives each call (LONG, SHORT, FLAT) as its answer, in one batch.

    The model chooses among the three calls instead of writing free text, so every decision is a clear call and a small
    model that has never answered in this format still gets a learning signal from the first step.
    """
    p = prompt_ids(tok, q)
    seqs = [p + tok(c, add_special_tokens=False)["input_ids"] for c in CALLS]
    width, pad = max(map(len, seqs)), tok.pad_token_id or tok.eos_token_id
    ids = torch.tensor([s + [pad] * (width - len(s)) for s in seqs])
    mask = torch.tensor([[1] * len(s) + [0] * (width - len(s)) for s in seqs])
    logp = torch.log_softmax(model(input_ids=ids, attention_mask=mask).logits.float(), -1)
    return torch.stack([sum(logp[k, j - 1, s[j]] for j in range(len(p), len(s))) for k, s in enumerate(seqs)])


@torch.no_grad()
def best_call(model, tok, q):
    model.eval()
    return CALLS[int(call_scores(model, tok, q).argmax())]


def evaluate(model, tok, rows):
    """Average regret per decision on the hidden test, plus the profit of simple rules for the log."""
    regret, profit, rules = 0.0, 0.0, dict.fromkeys(CALLS, 0.0)
    for r in rows:
        move, funding = outcome(r["a"])
        got = reward(best_call(model, tok, r["q"]), move, funding)
        regret += max(reward(c, move, funding) for c in CALLS) - got
        profit += got
        for c in CALLS:
            rules[c] += reward(c, move, funding)
    return regret / max(len(rows), 1), profit, rules


def train(model, tok, rows, seed):
    """GRPO over the three calls. model: a trainable (LoRA) model."""
    random.seed(seed)
    torch.manual_seed(seed)
    opt = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=LR)
    for _ in range(EPOCHS):
        order = list(range(len(rows)))
        random.shuffle(order)
        for i in order:
            move, funding = outcome(rows[i]["a"])
            model.train()
            policy = torch.log_softmax(call_scores(model, tok, rows[i]["q"]), -1)
            picks = torch.multinomial(policy.exp().detach(), GROUP, replacement=True)
            rs = torch.tensor([reward(CALLS[k], move, funding, training=True) for k in picks.tolist()])
            if float(rs.std()) < 1e-6:
                continue  # every call in the group earned the same: nothing to prefer
            adv = (rs - rs.mean()) / (rs.std() + 1e-6)
            # shortcut: one gradient step per sampled group, so the policy ratio is 1 and clipping/KL are left out;
            # add the clipped ratio and a KL term to a frozen reference when doing several steps per group.
            loss = -(adv * policy[picks]).mean()
            loss.backward()
            opt.step()
            opt.zero_grad()
    return model


if __name__ == "__main__":  # self-check of the reward and the answer format
    assert outcome("LONG. Next 4h: +2.10%, funding -0.0030%.") == (2.10, -0.003)
    assert math.isclose(reward("LONG", 2.10, -0.003), 2.10 - 0.09 + 0.003)
    assert math.isclose(reward("SHORT", -1.40, 0.012), 1.40 - 0.09 + 0.012)
    assert reward("FLAT", 5.0, 0.0) == 0.0 and reward("FLAT", 5.0, 0.0, training=True) < 0
    assert reward(None, 1.0, 0.0) == UNCLEAR
    assert parse_call(" short, because") == "SHORT" and parse_call("I think long") is None
    for bad in ["LONG", "BUY. Next 4h: +1%, funding 0%.", "LONG. Next 4h: 1%"]:
        try:
            outcome(bad)
            raise AssertionError(bad)
        except ValueError:
            pass
    print("grpo self-check ok")
