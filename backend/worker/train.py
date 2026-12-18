"""One training round: LoRA fine-tune on every member's data, and each member's Shapley value on the hidden test.

Usage: python train.py spec.json   (spec written by api/src/worker.mjs)
spec.trainer: "sft" (learn from example answers, error = hidden-test loss) or "grpo" (learn from rewards, see grpo.py).
Writes <out_dir>/adapter/ and <out_dir>/result.json:
  base_loss  hidden-test loss of the untouched open model (shown on-chain as baseEvalMilli)
  prev_loss  loss of the previous round's model (the baseline this round must beat)
  full_loss  loss after training on everyone's data
  shapley    {account: Shapley value, in loss units, of the member's data}
Shapley: exact over every coalition when 2^n - 1 <= SHAPLEY_BUDGET trainings, else Monte-Carlo permutations
until the budget of distinct coalitions is spent. Each coalition trains with the same seed.
Progress lines go to stdout (the job log); warnings stay on stderr.
"""
import copy
import json
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import torch
from peft import LoraConfig, PeftModel, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer

from common import encode, load_jsonl, log, shapley_round  # noqa: E402
import grpo  # noqa: E402

EPOCHS = int(os.environ.get("TRAIN_EPOCHS", "2"))
LR = float(os.environ.get("TRAIN_LR", "2e-4"))


def seed_all(seed):
    random.seed(seed)
    torch.manual_seed(seed)


@torch.no_grad()
def eval_loss(model, test):
    model.eval()
    total, count = 0.0, 0
    for ids, labels in test:
        out = model(input_ids=torch.tensor([ids]), labels=torch.tensor([labels]))
        n = sum(1 for x in labels[1:] if x != -100)  # tokens the loss is averaged over (labels are shifted)
        total += out.loss.item() * n
        count += n
    return total / max(count, 1)


def fresh(base, spec):
    m = copy.deepcopy(base)
    if spec["prev_adapter"]:
        return PeftModel.from_pretrained(m, spec["prev_adapter"], is_trainable=True)
    cfg = LoraConfig(r=spec["lora_rank"], lora_alpha=2 * spec["lora_rank"], lora_dropout=0.05,
                     target_modules=spec["lora_targets"], task_type="CAUSAL_LM")
    return get_peft_model(m, cfg)


def train(base, spec, examples, seed):
    seed_all(seed)
    model = fresh(base, spec)
    model.train()
    opt = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=LR)
    for _ in range(EPOCHS):
        order = list(range(len(examples)))
        random.shuffle(order)
        for i in order:
            ids, labels = examples[i]
            loss = model(input_ids=torch.tensor([ids]), labels=torch.tensor([labels])).loss
            loss.backward()
            opt.step()
            opt.zero_grad()
    return model


def main():
    spec = json.load(open(sys.argv[1], encoding="utf-8"))
    torch.set_num_threads(max(1, os.cpu_count() or 1))
    cuda = torch.cuda.is_available()
    if cuda:  # tensors made here and in grpo.py land on the GPU too
        torch.set_default_device("cuda")
    tok = AutoTokenizer.from_pretrained(spec["base_model"])
    dtype = torch.bfloat16 if cuda else torch.float32
    base = AutoModelForCausalLM.from_pretrained(spec["base_model"], dtype=dtype).to("cuda" if cuda else "cpu")
    rl = spec.get("trainer", "sft") == "grpo"
    if rl:
        enc = lambda rows: rows  # noqa: E731
        eval_loss_ = lambda model, test: grpo.evaluate(model, tok, test)[0]  # noqa: E731
        train_ = lambda base, spec, rows, seed: grpo.train(fresh(base, spec), tok, rows, seed)  # noqa: E731
    else:
        enc = lambda rows: [encode(tok, r["q"], r["a"]) for r in rows]  # noqa: E731
        eval_loss_, train_ = eval_loss, train

    device = torch.cuda.get_device_name(0) if cuda else "CPU"
    log(f"device {device}")
    log(f"base model {spec['base_model']} on {'cuda' if cuda else 'cpu'} ({str(dtype).split('.')[-1]}), adapter rank {spec['lora_rank']}")
    test = enc(load_jsonl(spec["test_path"]))
    data = {m["account"]: enc(load_jsonl(m["path"])) for m in spec["members"]}
    accounts = sorted(data)
    if rl:
        _, _, rules = grpo.evaluate(base, tok, test)
        log("rules on the hidden test, total % after fees and funding: " + ", ".join(f"always {c} {v:+.1f}%" for c, v in rules.items()))
    base_loss = eval_loss_(base, test)
    prev_loss = eval_loss_(fresh(base, spec), test) if spec["prev_adapter"] else base_loss
    log(f"hidden test: {len(test)} questions, {'regret per decision' if rl else 'error'} {prev_loss:.3f} before this round")

    full_loss, shapley, full_model = shapley_round(
        accounts, prev_loss, lambda c: (lambda m: (eval_loss_(m, test), m))(train_(base, spec, [x for a in accounts if a in c for x in data[a]], spec["seed"])),
        spec["seed"])

    os.makedirs(spec["out_dir"], exist_ok=True)
    full_model.save_pretrained(os.path.join(spec["out_dir"], "adapter"))
    log(f"error {prev_loss:.3f} -> {full_loss:.3f}")
    json.dump({"base_loss": base_loss, "prev_loss": prev_loss, "full_loss": full_loss, "shapley": shapley, "device": device},
              open(os.path.join(spec["out_dir"], "result.json"), "w"))


if __name__ == "__main__":
    main()
