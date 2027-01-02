#!/usr/bin/env python3
"""
Sentinel Grid / Cinema Grid — DINOv3 Colab T4 Dense Vision Worker
=================================================================
Runs Meta DINOv3 (`facebook/dinov3-vits16-pretrain-lvd1689m`, `vitb16`, `vitl16`)
on Google Colab Tesla T4 GPU (with automatic ungated Apache-2.0 `facebook/dinov2-small`
fallback if `HF_TOKEN` is not set).

Exposes HTTP JSON endpoints consumed by `integration/cinema-grid/dinov3-vision.mjs`:
  - POST /vision/depth          -> Dense patch feature 3D depth estimation
  - POST /vision/correspondence -> Patch-to-patch cosine correspondence across frames

Colab T4 Quickstart:
  !pip install -q transformers timm pillow fastapi uvicorn torch
  !HF_TOKEN=hf_... python dinov3_cinema_worker.py
"""
import base64
import io
import os
import time
from typing import Dict, Any

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image
from transformers import AutoImageProcessor, AutoModel

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")
DEFAULT_MODEL = os.environ.get("DINOV3_MODEL", "facebook/dinov3-vits16-pretrain-lvd1689m")
FALLBACK_APACHE_MODEL = "facebook/dinov2-small"

_MODEL_CACHE: Dict[str, Any] = {}


def load_dino_backbone(model_id: str = DEFAULT_MODEL):
    if model_id in _MODEL_CACHE:
        return _MODEL_CACHE[model_id]
    token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN")
    try:
        proc = AutoImageProcessor.from_pretrained(model_id, token=token)
        model = AutoModel.from_pretrained(model_id, token=token).to(DEVICE).eval()
        _MODEL_CACHE[model_id] = (proc, model, model_id)
        return proc, model, model_id
    except Exception as exc:
        print(f"[dinov3-worker] Could not load gated {model_id} ({exc}); falling back to Apache-2.0 {FALLBACK_APACHE_MODEL}")
        if FALLBACK_APACHE_MODEL not in _MODEL_CACHE:
            proc = AutoImageProcessor.from_pretrained(FALLBACK_APACHE_MODEL)
            model = AutoModel.from_pretrained(FALLBACK_APACHE_MODEL).to(DEVICE).eval()
            _MODEL_CACHE[FALLBACK_APACHE_MODEL] = (proc, model, FALLBACK_APACHE_MODEL)
        return _MODEL_CACHE[FALLBACK_APACHE_MODEL]


def decode_image(b64: str) -> Image.Image:
    raw = b64.split(",", 1)[1] if "," in b64 else b64
    return Image.open(io.BytesIO(base64.b64decode(raw))).convert("RGB")


@torch.no_grad()
def extract_patch_tokens(image: Image.Image, model_id: str):
    proc, model, active_id = load_dino_backbone(model_id)
    inputs = proc(images=image, return_tensors="pt").to(DEVICE)
    out = model(**inputs)
    tokens = out.last_hidden_state[0]  # [1 + reg + N_patches, D]
    # Drop CLS (+ any register tokens) to keep square patch grid
    n_total = tokens.shape[0]
    side = int(np.floor(np.sqrt(n_total - 1)))
    n_patches = side * side
    patches = tokens[-n_patches:]  # [side*side, D]
    patches = F.normalize(patches, dim=-1)
    return patches, side, active_id


def run_depth_3d(image_b64: str, model_id: str = DEFAULT_MODEL) -> Dict[str, Any]:
    t0 = time.time()
    img = decode_image(image_b64)
    patches, side, active_id = extract_patch_tokens(img, model_id)
    # First principal component of dense DINOv3 patch features correlates strongly
    # with foreground/background depth separation; orient lower rows as closer foreground.
    centered = patches - patches.mean(dim=0, keepdim=True)
    _, _, vh = torch.linalg.svd(centered, full_matrices=False)
    pc1 = (centered @ vh[0]).view(side, side).detach().cpu().numpy()
    if pc1[-2:].mean() > pc1[:2].mean():
        pc1 = -pc1
    d_norm = (pc1 - pc1.min()) / max(float(pc1.max() - pc1.min()), 1e-6)
    fg = float((d_norm < 0.33).mean() * 100.0)
    mg = float(((d_norm >= 0.33) & (d_norm < 0.66)).mean() * 100.0)
    bg = float((d_norm >= 0.66).mean() * 100.0)
    return {
        "hfModelId": active_id,
        "patchGridShape": [side, side],
        "depthStats": {
            "minDepth": round(float(d_norm.min()), 3),
            "medianDepth": round(float(np.median(d_norm)), 3),
            "maxDepth": round(float(d_norm.max()), 3),
            "depthDynamicRange": round(float(d_norm.max() - d_norm.min()), 3),
        },
        "layerCoverage": {
            "foregroundPct": round(fg, 1),
            "midgroundPct": round(mg, 1),
            "backgroundPct": round(bg, 1),
        },
        "workerMs": round((time.time() - t0) * 1000.0, 1),
    }


def run_correspondence(frame_a_b64: str, frame_b_b64: str, model_id: str = DEFAULT_MODEL) -> Dict[str, Any]:
    t0 = time.time()
    p_a, side, active_id = extract_patch_tokens(decode_image(frame_a_b64), model_id)
    p_b, _, _ = extract_patch_tokens(decode_image(frame_b_b64), model_id)
    sim_matrix = p_a @ p_b.T  # [N, N]
    best_sim, best_idx = sim_matrix.max(dim=-1)
    idx_a = torch.arange(side * side, device=p_a.device)
    ay, ax = idx_a // side, idx_a % side
    by, bx = best_idx // side, best_idx % side
    drift_patches = torch.sqrt((ay - by).float() ** 2 + (ax - bx).float() ** 2)
    mean_sim = float(best_sim.mean().item())
    consistent_ratio = float((best_sim >= 0.70).float().mean().item())
    mean_drift_px = float(drift_patches.mean().item()) * 16.0
    return {
        "hfModelId": active_id,
        "meanCosineSimilarity": round(mean_sim, 4),
        "consistentPatchRatio": round(consistent_ratio, 4),
        "meanPatchDriftPx": round(mean_drift_px, 2),
        "verdict": "CONSISTENT" if mean_sim >= 0.72 else "DRIFT_WARNING",
        "workerMs": round((time.time() - t0) * 1000.0, 1),
    }


if __name__ == "__main__":
    import uvicorn
    from fastapi import FastAPI
    from pydantic import BaseModel

    app = FastAPI(title="Sentinel Cinema Grid — DINOv3 Vision Worker")

    class DepthReq(BaseModel):
        imagePngBase64: str
        modelId: str = DEFAULT_MODEL

    class CorrReq(BaseModel):
        frameAPngBase64: str
        frameBPngBase64: str
        modelId: str = DEFAULT_MODEL

    @app.post("/vision/depth")
    def api_depth(req: DepthReq):
        return run_depth_3d(req.imagePngBase64, req.modelId)

    @app.post("/vision/correspondence")
    def api_corr(req: CorrReq):
        return run_correspondence(req.frameAPngBase64, req.frameBPngBase64, req.modelId)

    port = int(os.environ.get("DINOV3_PORT", "8195"))
    print(f"[dinov3-worker] Starting on 127.0.0.1:{port} | Device: {DEVICE}")
    uvicorn.run(app, host="127.0.0.1", port=port)
