"""Training round and answers for bigger models, on a provider's GPUs (River or Tinker) instead of this machine.

Usage: python remote.py spec.json   (same spec and result.json as train.py, plus spec.via = "River" | "Tinker")
       python remote.py --self-test (whole round against a fake provider, no network)
The adapter stays on the provider: <out_dir>/adapter/remote.json holds {via, base_model, train_path, sample_path}.
Keys: RIVER_API_KEY (pip install river-client), TINKER_API_KEY (pip install tinker). Only "sft" runs here.
"""
import json
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import encode, load_jsonl, log, prompt_text, shapley_round  # noqa: E402

EPOCHS = int(os.environ.get("TRAIN_EPOCHS", "2"))
LR = float(os.environ.get("TRAIN_LR", "2e-4"))
BATCH = int(os.environ.get("REMOTE_BATCH", "8"))
RANK = int(os.environ.get("REMOTE_LORA_RANK", "16"))
MAX_NEW_TOKENS = int(os.environ.get("MAX_NEW_TOKENS", "256"))


def shifted(tok, q, a):
    """Next-token targets with weight 1 on the answer only (the prompt is context)."""
    ids, labels = encode(tok, q, a)
    return ids, ids[1:] + [tok.eos_token_id], [1.0 if x != -100 else 0.0 for x in labels[1:]] + [0.0]


def batches(rows, rng=None):
    rows = list(rows)
    if rng:
        rng.shuffle(rows)
    return [rows[i:i + BATCH] for i in range(0, len(rows), BATCH)]


class River:
    # shortcut: written from docs.river.ai (river-client 0.17), not yet run against a live account; check on the first real round.
    def __init__(self, base_model):
        import river_client as river
        self.river, self.base = river, base_model
        self.client = river.Client(api_key=os.environ["RIVER_API_KEY"])
        self.session = self.client.session(project="collegium").__enter__()
        from transformers import AutoTokenizer
        self.tok = AutoTokenizer.from_pretrained(base_model)

    def model(self, prev, seed):
        lora = self.river.LoraConfig(rank=RANK, seed=seed)
        return self.session.create_model(base_model=self.base, lora=lora, checkpoint=prev) if prev else \
            self.session.create_model(base_model=self.base, lora=lora)

    def data(self, rows):
        return [dict(zip(("input_ids", "target_tokens", "weights"), shifted(self.tok, r["q"], r["a"]))) for r in rows]

    def train(self, rows, prev, seed):
        m, rng = self.model(prev, seed), random.Random(seed)
        for _ in range(EPOCHS):
            for b in batches(self.data(rows), rng):
                m.forward_backward(b, loss_fn="cross_entropy")
                m.optim_step(lr=LR)
        return m

    def loss(self, m, rows):
        out = [(m.forward(b, loss_fn="cross_entropy").metrics["loss"], sum(sum(d["weights"]) for d in b)) for b in batches(self.data(rows))]
        return sum(l * n for l, n in out) / max(sum(n for _, n in out), 1)

    def save(self, m, name):
        return {"train_path": m.save_weights(f"{name}-train", mode="training").path,
                "sample_path": m.save_weights(name, mode="inference").path}

    def sample(self, sample_path, question):
        kw = {"checkpoint": sample_path} if sample_path else {}
        out = self.client.sample([prompt_text(self.tok, question)], base_model=self.base, max_tokens=MAX_NEW_TOKENS, temperature=0.0, **kw)
        return out[0].text.strip()


class Tinker:
    # shortcut: written from tinker-docs.thinkingmachines.ai, not yet run against a live account; check on the first real round.
    def __init__(self, base_model):
        import tinker
        from tinker import types
        self.types, self.base = types, base_model
        self.sc = tinker.ServiceClient()  # reads TINKER_API_KEY
        self.tok = None

    def model(self, prev, seed):
        tc = self.sc.create_training_client_from_state(prev) if prev else \
            self.sc.create_lora_training_client(base_model=self.base, rank=RANK)
        self.tok = self.tok or tc.get_tokenizer()
        return tc

    def data(self, rows):
        out = []
        for r in rows:
            ids, targets, weights = shifted(self.tok, r["q"], r["a"])
            out.append(self.types.Datum(model_input=self.types.ModelInput.from_ints(tokens=ids),
                                        loss_fn_inputs={"target_tokens": targets, "weights": weights}))
        return out

    @staticmethod
    def nll(result, data):
        """Weighted mean negative log-likelihood per answer token."""
        total = count = 0.0
        for out, d in zip(result.loss_fn_outputs, data):
            w = list(d.loss_fn_inputs["weights"].tolist() if hasattr(d.loss_fn_inputs["weights"], "tolist") else d.loss_fn_inputs["weights"])
            lp = out["logprobs"].tolist()
            total -= sum(a * b for a, b in zip(lp, w))
            count += sum(w)
        return total, count

    def train(self, rows, prev, seed):
        tc, rng = self.model(prev, seed), random.Random(seed)
        for _ in range(EPOCHS):
            for b in batches(self.data(rows), rng):
                tc.forward_backward(b, "cross_entropy").result()
                tc.optim_step(self.types.AdamParams(learning_rate=LR)).result()
        return tc

    def loss(self, tc, rows):
        total = count = 0.0
        for b in batches(self.data(rows)):
            t, n = self.nll(tc.forward(b, "cross_entropy").result(), b)
            total, count = total + t, count + n
        return total / max(count, 1)

    def save(self, tc, name):
        return {"train_path": tc.save_state(name=f"{name}-train").result().path,
                "sample_path": tc.save_weights_for_sampler(name=name).result().path}

    def sample(self, sample_path, question):
        if self.tok is None:
            from transformers import AutoTokenizer
            self.tok = AutoTokenizer.from_pretrained(self.base)
        sampler = self.sc.create_sampling_client(model_path=sample_path) if sample_path else self.sc.create_sampling_client(base_model=self.base)
        prompt = self.types.ModelInput.from_ints(tokens=self.tok(prompt_text(self.tok, question), add_special_tokens=False)["input_ids"])
        res = sampler.sample(prompt=prompt, num_samples=1,
                             sampling_params=self.types.SamplingParams(max_tokens=MAX_NEW_TOKENS, temperature=0.0)).result()
        return self.tok.decode(res.sequences[0].tokens, skip_special_tokens=True).strip()


class Fake:
    """Stands in for a provider in --self-test: each answer containing "good" lowers the loss."""
    def __init__(self, base_model):
        self.saved = 0

    def train(self, rows, prev, seed):
        return {"good": sum("good" in r["a"] for r in rows) + (prev or {}).get("good", 0)}

    def loss(self, m, rows):
        return 2.0 / (1 + 0.1 * m["good"])

    def save(self, m, name):
        self.saved += 1
        return {"train_path": dict(m), "sample_path": f"fake://{name}"}

    def sample(self, sample_path, question):
        return f"answer from {sample_path or 'base'}"


PROVIDERS = {"River": River, "Tinker": Tinker, "Fake": Fake}
_clients = {}


def provider(via, base_model):
    if (via, base_model) not in _clients:
        _clients[(via, base_model)] = PROVIDERS[via](base_model)
    return _clients[(via, base_model)]


def generate(via, base_model, adapter_dir, question):
    """Answer from the provider; adapter_dir is a round's adapter folder (with remote.json) or None for the open model."""
    path = json.load(open(os.path.join(adapter_dir, "remote.json")))["sample_path"] if adapter_dir else None
    return provider(via, base_model).sample(path, question)


def run(spec):
    if spec.get("trainer", "sft") != "sft":
        raise SystemExit(f"{spec['via']} runs only example-answer (sft) rounds")
    p = provider(spec["via"], spec["base_model"])
    prev = json.load(open(os.path.join(spec["prev_adapter"], "remote.json")))["train_path"] if spec["prev_adapter"] else None
    log(f"device {spec['via']}")
    log(f"training {spec['base_model']} on {spec['via']}, adapter rank {RANK}")
    test = load_jsonl(spec["test_path"])
    data = {m["account"]: load_jsonl(m["path"]) for m in spec["members"]}
    accounts = sorted(data)
    base_loss = p.loss(p.train([], None, spec["seed"]), test)  # an untrained LoRA leaves the base unchanged
    prev_loss = p.loss(p.train([], prev, spec["seed"]), test) if prev else base_loss
    log(f"hidden test: {len(test)} questions, error {prev_loss:.3f} before this round")
    for a in accounts:
        log(f"training {a} on {len(data[a])} examples")

    def train_eval(coalition):
        m = p.train([x for a in accounts if a in coalition for x in data[a]], prev, spec["seed"])
        return p.loss(m, test), m

    full_loss, shapley, full = shapley_round(accounts, prev_loss, train_eval, spec["seed"])
    out = os.path.join(spec["out_dir"], "adapter")
    os.makedirs(out, exist_ok=True)
    saved = p.save(full, f"model-{spec['seed']}")
    json.dump({"via": spec["via"], "base_model": spec["base_model"], **saved}, open(os.path.join(out, "remote.json"), "w"))
    log(f"error {prev_loss:.3f} -> {full_loss:.3f}")
    json.dump({"base_loss": base_loss, "prev_loss": prev_loss, "full_loss": full_loss, "shapley": shapley, "device": spec["via"]},
              open(os.path.join(spec["out_dir"], "result.json"), "w"))


def self_test():
    import tempfile
    d = tempfile.mkdtemp()
    w = lambda name, rows: (open(os.path.join(d, name), "w").write("\n".join(json.dumps(r) for r in rows)), os.path.join(d, name))[1]  # noqa: E731
    rows = lambda a, n: [{"q": f"q{i}", "a": a} for i in range(n)]  # noqa: E731
    spec = {"via": "Fake", "base_model": "x/y", "prev_adapter": None, "seed": 1, "trainer": "sft", "out_dir": os.path.join(d, "out"),
            "test_path": w("t.jsonl", rows("x", 5)),
            "members": [{"account": "0xa", "path": w("a.jsonl", rows("good", 10))}, {"account": "0xb", "path": w("b.jsonl", rows("bad", 10))}]}
    run(spec)
    res = json.load(open(os.path.join(d, "out", "result.json")))
    assert res["full_loss"] < res["prev_loss"] and res["shapley"]["0xa"] > 0 and abs(res["shapley"]["0xb"]) < 1e-9, res
    adapter = os.path.join(d, "out", "adapter")
    assert json.load(open(os.path.join(adapter, "remote.json")))["sample_path"] == "fake://model-1"
    assert generate("Fake", "x/y", adapter, "hi") == "answer from fake://model-1" and generate("Fake", "x/y", None, "hi") == "answer from base"
    spec2 = {**spec, "prev_adapter": adapter, "out_dir": os.path.join(d, "out2"), "seed": 2}
    run(spec2)  # next round continues from the saved adapter
    assert json.load(open(os.path.join(d, "out2", "result.json")))["prev_loss"] == res["full_loss"]
    print("remote.py self-test ok")


if __name__ == "__main__":
    self_test() if sys.argv[1:] == ["--self-test"] else run(json.load(open(sys.argv[1], encoding="utf-8")))
