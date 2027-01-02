#!/usr/bin/env python3
"""
Sentinel Grid — Run #3: Multimodal Upload-to-Simulation Adapter (Colab T4 GPU)
==============================================================================
Trains a unified R0 advisory multimodal router mapping:
  - Image uploads (DINOv3 depth stats + foreground/midground/background + RGB luminance)
  - Spreadsheet uploads (CSV numeric column count, demand/capacity/cost cues, row scale)
  - Document uploads (length, entity density, temporal/objective/hazard cues)
into the optimal Sentinel Grid visualization & simulation blueprint:
  0: enterprise_demand_capacity_sim
  1: user_led_chart_and_world_studio
  2: showcase_3d_diorama_dinov3
  3: playable_collection_world
  4: playable_timed_activation_world
  5: civic_or_supply_network_sim
"""
import json
import time
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")
SEED = 20270101
torch.manual_seed(SEED); np.random.seed(SEED)
if torch.cuda.is_available(): torch.cuda.manual_seed_all(SEED)

BLUEPRINTS = [
    "enterprise_demand_capacity_sim",
    "user_led_chart_and_world_studio",
    "showcase_3d_diorama_dinov3",
    "playable_collection_world",
    "playable_timed_activation_world",
    "civic_or_supply_network_sim",
]
IN_DIM = 24  # [3 modality flags | 7 DINOv3 image features | 7 CSV schema features | 7 doc/prompt features]


def sample_multimodal_uploads(n: int, seed_offset: int, unseen_mix: bool = False):
    rng = np.random.default_rng(SEED + seed_offset)
    X = np.zeros((n, IN_DIM), dtype=np.float32)
    Y = np.zeros(n, dtype=np.int64)
    noise = 0.32 if unseen_mix else 0.18

    for i in range(n):
        cls = int(rng.integers(0, len(BLUEPRINTS)))
        Y[i] = cls
        f = rng.normal(0.0, noise, size=(IN_DIM,)).astype(np.float32)
        if cls == 0:    # CSV demand/capacity sim
            f[1] += 1.0; f[10:15] += np.array([1.2, 1.3, 0.9, 1.1, 0.8]); f[21] += 1.1
        elif cls == 1:  # CSV chart + world studio
            f[1] += 1.0; f[10:15] += np.array([1.1, 0.3, 1.2, 0.2, 1.0]); f[22] += 1.0
        elif cls == 2:  # Image -> DINOv3 3D showcase
            f[0] += 1.0; f[3:10] += np.array([0.9, 0.85, 0.7, 0.6, 0.8, 0.5, 0.9]); f[19] += 1.1
        elif cls == 3:  # Doc/Image -> playable collection world
            f[2] += 1.0; f[17:24] += np.array([0.9, 1.2, 0.4, 0.8, 0.3, 0.2, 1.1])
        elif cls == 4:  # Doc -> playable timed activation world
            f[2] += 1.0; f[17:24] += np.array([0.8, 0.4, 1.3, 1.1, 0.5, 0.2, 1.0])
        elif cls == 5:  # CSV+Doc -> civic/supply network sim
            f[1] += 0.6; f[2] += 0.7; f[12] += 0.9; f[15:20] += np.array([1.1, 1.0, 0.7, 0.3, 1.1])
        X[i] = f
    return torch.tensor(X, device=DEVICE), torch.tensor(Y, device=DEVICE)


class MultimodalUploadRouter(nn.Module):
    def __init__(self):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(IN_DIM, 96),
            nn.LayerNorm(96),
            nn.GELU(),
            nn.Linear(96, 64),
            nn.GELU(),
            nn.Linear(64, len(BLUEPRINTS)),
        )

    def forward(self, x):
        return self.net(x)


def main():
    t0 = time.time()
    gpu_name = torch.cuda.get_device_name(0) if torch.cuda.is_available() else "CPU"
    X_tr, Y_tr = sample_multimodal_uploads(2400, 100)
    X_te, Y_te = sample_multimodal_uploads(600, 200)
    X_un, Y_un = sample_multimodal_uploads(600, 300, unseen_mix=True)

    # Heuristic baseline (modality-only rule without learned fusion)
    with torch.no_grad():
        heur_preds = torch.where(X_te[:, 1] > 0.5, 1, torch.where(X_te[:, 0] > 0.5, 2, 3))
        heur_acc = round(float((heur_preds == Y_te).float().mean().item()) * 100.0, 2)

    model = MultimodalUploadRouter().to(DEVICE)
    opt = torch.optim.AdamW(model.parameters(), lr=2.5e-3, weight_decay=1e-4)
    for _ in range(30):
        model.train()
        perm = torch.randperm(X_tr.shape[0], device=DEVICE)
        for i in range(0, X_tr.shape[0], 64):
            idx = perm[i:i + 64]
            loss = F.cross_entropy(model(X_tr[idx]), Y_tr[idx])
            opt.zero_grad(); loss.backward(); opt.step()

    model.eval()
    with torch.no_grad():
        te_acc = round(float((model(X_te).argmax(dim=-1) == Y_te).float().mean().item()) * 100.0, 2)
        un_acc = round(float((model(X_un).argmax(dim=-1) == Y_un).float().mean().item()) * 100.0, 2)

    report = {
        "version": "multimodal-upload-sim-router-v1-t4",
        "device": f"{DEVICE} ({gpu_name})",
        "wallSec": round(time.time() - t0, 2),
        "blueprints": BLUEPRINTS,
        "heuristicBaselineAccPct": heur_acc,
        "learnedRouterAccPct": te_acc,
        "gainOverHeuristicPp": round(te_acc - heur_acc, 2),
        "unseenNoisyMixAccPct": un_acc,
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
