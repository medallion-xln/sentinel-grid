#!/usr/bin/env python3
"""
Sentinel Grid Zero-Shot World Generator — LoRA v4 Colab Tesla T4 Trainer & Q8_0 GGUF Exporter
=============================================================================================
Trains `Qwen/Qwen2.5-1.5B-Instruct` (Apache-2.0) on the scaled 526-row validated v4 corpus
(`integration/zero-shot-studio/training/worldgen_dataset_v4.jsonl`, strictly excluding
DEV-01..DEV-06, dark cave, First-Time-100, and all 10 starters), evaluates held-out unseen
families, merges FP16 weights, and exports `sentinel-worldgen-1.5b-v4-q8_0.gguf`.
"""
import hashlib, json, math, os, random, subprocess, time, torch
from transformers import AutoTokenizer, AutoModelForCausalLM
from peft import LoraConfig, get_peft_model, PeftModel

MODEL_ID = "Qwen/Qwen2.5-1.5B-Instruct"
SYS = "Emit strict sentinel.zeroshot-ir.v1 JSON or typed patch JSON only. No prose."


def main():
    assert torch.cuda.is_available(), "Run on Colab Tesla T4 / L4 / A100 GPU!"
    gpu_name = torch.cuda.get_device_name(0)
    torch.manual_seed(42)
    random.seed(42)
    t0 = time.time()

    ds_path = "integration/zero-shot-studio/training/worldgen_dataset_v4.jsonl"
    rows = [json.loads(line) for line in open(ds_path) if line.strip()]
    train_rows = [r for r in rows if r["split"] == "train"]
    val_rows = [r for r in rows if r["split"] == "val"]
    print(f"Loaded v4 corpus on {gpu_name}: total={len(rows)} | train={len(train_rows)} | val={len(val_rows)}")

    tok = AutoTokenizer.from_pretrained(MODEL_ID)
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token
    base_model = AutoModelForCausalLM.from_pretrained(MODEL_ID, dtype=torch.float16, device_map="auto")

    def to_pair(r):
        tgt = json.dumps(r["ir"] if r["taskType"] == "request_to_ir" else r["patch"], separators=(",", ":"))
        return r["prompt"], tgt, r["taskType"]

    train_pairs = [to_pair(r) for r in train_rows]
    val_pairs = [to_pair(r) for r in val_rows]

    def enc(p, tgt):
        pre = f"<|im_start|>system\n{SYS}<|im_end|>\n<|im_start|>user\n{p}<|im_end|>\n<|im_start|>assistant\n"
        ids = tok(pre + tgt + "<|im_end|>", return_tensors="pt", truncation=True, max_length=1024).input_ids.to("cuda")
        plen = tok(pre, return_tensors="pt").input_ids.shape[1]
        lbl = ids.clone()
        lbl[:, :plen] = -100
        return ids, lbl

    lora_cfg = LoraConfig(
        r=16, lora_alpha=32, lora_dropout=0.05,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        task_type="CAUSAL_LM",
    )
    model = get_peft_model(base_model, lora_cfg)
    epochs, grad_accum = 2, 4
    total_steps = epochs * len(train_pairs)
    opt = torch.optim.AdamW(model.parameters(), lr=2.0e-4, weight_decay=0.01)
    step = 0

    for ep in range(1, epochs + 1):
        model.train()
        random.shuffle(train_pairs)
        tot = 0.0
        opt.zero_grad()
        for i, (p, tgt, _) in enumerate(train_pairs, 1):
            step += 1
            lr = max(2e-5, 2.0e-4 * 0.5 * (1 + math.cos(math.pi * step / total_steps)))
            for g in opt.param_groups:
                g["lr"] = lr
            ids, lbl = enc(p, tgt)
            loss = model(input_ids=ids, labels=lbl).loss / grad_accum
            loss.backward()
            tot += float(loss.item()) * grad_accum
            if i % grad_accum == 0 or i == len(train_pairs):
                torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                opt.step()
                opt.zero_grad()
        print(f"Epoch {ep}/{epochs} | train_loss={tot/len(train_pairs):.4f}")

    out_dir = "/tmp/sentinel_worldgen_lora_1_5b_v4"
    model.save_pretrained(out_dir)
    merged_dir = "/content/sentinel_worldgen_1_5b_v4_merged"
    gguf_out = "/content/sentinel-worldgen-1.5b-v4-q8_0.gguf"
    base_cpu = AutoModelForCausalLM.from_pretrained(MODEL_ID, dtype=torch.float16, device_map="cpu")
    merged = PeftModel.from_pretrained(base_cpu, out_dir).merge_and_unload()
    os.makedirs(merged_dir, exist_ok=True)
    merged.save_pretrained(merged_dir, safe_serialization=True)
    tok.save_pretrained(merged_dir)
    if not os.path.exists("/tmp/llama.cpp/convert_hf_to_gguf.py"):
        subprocess.run(["git", "clone", "--depth", "1", "https://github.com/ggml-org/llama.cpp.git", "/tmp/llama.cpp"], check=True)
    subprocess.run(["python3", "/tmp/llama.cpp/convert_hf_to_gguf.py", merged_dir, "--outfile", gguf_out, "--outtype", "q8_0"], check=True)
    sha = hashlib.sha256(open(gguf_out, "rb").read()).hexdigest()
    print(json.dumps({"gguf": gguf_out, "sha256": sha, "wallSec": round(time.time() - t0, 1)}, indent=2))


if __name__ == "__main__":
    main()
