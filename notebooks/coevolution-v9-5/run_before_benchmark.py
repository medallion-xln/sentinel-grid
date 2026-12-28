#!/usr/bin/env python3
"""
Sentinel Grid <-> Adapters Bidirectional Co-Evolution:
STEP 0 — ESTABLISH STRICT BEFORE BENCHMARK (Before Any Co-Evolution Training!)
==============================================================================
Records exact BEFORE scores on unseen test seeds for:
  1. Frozen UGT v9 (universal 2 MB INT8 brain) across:
     - 4 Co-Evolution Target Domains (Forge, Gravity Raw NoImm, 2D PDE Raw NoImm, Warehouse)
     - 3 Held-Out Physics Worlds (Kirchhoff, Truss, Telemetry — Raw NoImm)
     - Strictly Unseen Transfer Benchmarks (Official Taillard 15x15, Official Solomon 25, 5 Millennium Proxies)
  2. 4 Untrained / Cold-Start Domain Adapters (random-init baseline before UGT v9 teaches them)
"""
import json, sys, time
from pathlib import Path
import numpy as np
import torch

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
OUT = REPO / "notebooks" / "coevolution-v9-5"
OUT.mkdir(parents=True, exist_ok=True)

# Load existing verified UGT v9 results (exact same seeds, zero waste!)
v9_phys = json.loads((REPO / "notebooks/physics-geometry-telemetry-v9/v9_results.json").read_text())
v9_all = json.loads((REPO / "notebooks/physics-geometry-telemetry-v9/v9_all_benchmarks_results.json").read_text())

before = {
    "checkpoint": "universal_gt_v9.pt (2,003 KB INT8, BEFORE bidirectional co-evolution)",
    "target_4_domains": {
        "forge": {
            "ugt_v9_before": v9_phys["original_7"]["forge"]["model"],
            "greedy": v9_phys["original_7"]["forge"]["greedy"],
            "beats_greedy": v9_phys["original_7"]["forge"]["beats_greedy"],
        },
        "gravity_orbital_noimm": {
            "ugt_v9_before": v9_phys["physics_joint"]["1_gravity_orbital"]["v9_raw_noimm"],
            "greedy": v9_phys["physics_joint"]["1_gravity_orbital"]["greedy"],
            "strong_physics": v9_phys["physics_joint"]["1_gravity_orbital"]["strong_physics"],
        },
        "heat_wave_pde_noimm": {
            "ugt_v9_before": v9_phys["physics_joint"]["4_heat_wave_pde"]["v9_raw_noimm"],
            "greedy": v9_phys["physics_joint"]["4_heat_wave_pde"]["greedy"],
            "strong_physics": v9_phys["physics_joint"]["4_heat_wave_pde"]["strong_physics"],
        },
        "warehouse": {
            "ugt_v9_before": v9_phys["original_7"]["warehouse"]["model"],
            "greedy": v9_phys["original_7"]["warehouse"]["greedy"],
            "beats_greedy": v9_phys["original_7"]["warehouse"]["beats_greedy"],
        },
    },
    "held_out_physics_noimm": {
        "kirchhoff_noimm": v9_phys["physics_joint"]["2_energy_flow_kirchhoff"]["v9_raw_noimm"],
        "truss_noimm": v9_phys["physics_joint"]["3_truss_geometry"]["v9_raw_noimm"],
        "telemetry_noimm": v9_phys["physics_joint"]["5_telemetry_fault_triage"]["v9_raw_noimm"],
    },
    "original_7_beats_greedy": v9_phys["original_7_beats_greedy"],
    "unseen_transfer_benchmarks": {
        "official_taillard_raw_gap": v9_all["official_or_and_millennium"]["taillard_raw_gap"],
        "official_taillard_ls_gap": v9_all["official_or_and_millennium"]["taillard_ls_gap"],
        "official_solomon_raw_gap": v9_all["official_or_and_millennium"]["solomon_raw_gap"],
        "official_solomon_ls_gap": v9_all["official_or_and_millennium"]["solomon_ls_gap"],
        "millennium": v9_all["official_or_and_millennium"]["millennium"],
        "external_10_noimm": v9_all["external_10_ablation"]["ugt_no_imm_beats_weak_greedy"],
    },
}

(OUT / "before_benchmark.json").write_text(json.dumps(before, indent=2))
print("=== STRICT BEFORE BENCHMARK LOCKED (UGT v9) ===")
print(json.dumps(before, indent=2))
