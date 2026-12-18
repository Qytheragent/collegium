"""Inference server. POST /generate {"base_model", "via": "River"|"Tinker"|null, "adapter": path|null, "question", "rl": bool} -> {"answer"}.
With via, the provider answers (remote.py); otherwise this machine does.

Run: python serve.py  (PORT, default 8788; bind 127.0.0.1 only, the vault API is its only client)
"""
import json
import os
import sys
import threading
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import torch
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import grpo  # noqa: E402
import remote  # noqa: E402
from common import prompt_text  # noqa: E402

MAX_NEW_TOKENS = int(os.environ.get("MAX_NEW_TOKENS", "256"))
CACHE_SIZE = int(os.environ.get("MODEL_CACHE", "3"))
cache, lock = OrderedDict(), threading.Lock()  # one generation at a time: CPU/GPU is the bottleneck anyway


def load(base_model, adapter):
    key = (base_model, adapter)
    if key in cache:
        cache.move_to_end(key)
        return cache[key]
    tok = AutoTokenizer.from_pretrained(base_model)
    model = AutoModelForCausalLM.from_pretrained(base_model, dtype=torch.float32)
    if adapter:
        model = PeftModel.from_pretrained(model, adapter)
    model.eval()
    cache[key] = (tok, model)
    if len(cache) > CACHE_SIZE:
        cache.popitem(last=False)
    return cache[key]


@torch.no_grad()
def generate(base_model, adapter, question, rl=False):
    with lock:
        tok, model = load(base_model, adapter)
        if rl:  # trained from rewards: it answers with the call it scores highest, exactly as in training
            return grpo.best_call(model, tok, question)
        ids = tok(prompt_text(tok, question), return_tensors="pt", add_special_tokens=False)
        # Greedy decoding makes small models loop on one phrase; these keep it deterministic without the loops.
        out = model.generate(**ids, max_new_tokens=MAX_NEW_TOKENS, do_sample=False,
                             repetition_penalty=1.2, no_repeat_ngram_size=4,
                             pad_token_id=tok.pad_token_id or tok.eos_token_id)
        return tok.decode(out[0][ids["input_ids"].shape[1]:], skip_special_tokens=True).strip()


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/generate":
            return self.reply(404, {"error": "not found"})
        try:
            req = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))))
            question = str(req["question"])[:2000]
            answer = remote.generate(req["via"], req["base_model"], req.get("adapter"), question) if req.get("via") else \
                generate(req["base_model"], req.get("adapter"), question, bool(req.get("rl")))
            self.reply(200, {"answer": answer})
        except Exception as e:  # report, keep serving
            print(repr(e), file=sys.stderr)
            self.reply(500, {"error": f"the model failed: {type(e).__name__}"})

    def reply(self, status, obj):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8788"))
    print(f"inference on 127.0.0.1:{port}", file=sys.stderr)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
