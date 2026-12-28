#!/usr/bin/env python3
"""
Phase 1 BEFORE Baseline: Frozen UGT v8.2 (14-dim/4-dim, ZERO physics training)
vs. Naive Greedy vs. Random vs. Real Numerical Physics Solvers across all 5 Physics/Geometry/Telemetry Worlds!
"""
import importlib.util, json, sys, time
from pathlib import Path
import numpy as np
import torch

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
OUT = REPO / "notebooks" / "physics-geometry-telemetry-v9"
sys.path.insert(0, str(OUT))
import physics_worlds as pw  # noqa: E402

spec = importlib.util.spec_from_file_location(
    "u81", REPO / "notebooks/universal-graph-transformer-v8-1/run_ugt_v8_1_core_intelligence.py"
)
u81 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(u81)
DEVICE = u81.DEVICE


def load_ugt_v8_2():
    mdl = u81.UniversalGraphTransformerV6().to(DEVICE)
    mdl.load_state_dict(torch.load(REPO / "notebooks/universal-graph-transformer-v8-2/universal_gt_v8_2.pt", map_location=DEVICE, weights_only=True))
    mdl.eval()
    return mdl


@torch.no_grad()
def pick_v8(mdl, nf, ef, pm, am):
    n_act = int(am.sum())
    n_ent = int(nf.shape[0] - n_act)
    sc, _ = mdl(
        torch.from_numpy(nf[None]).to(DEVICE),
        torch.from_numpy(ef[None]).to(DEVICE),
        torch.from_numpy(pm[None]).to(DEVICE),
        torch.from_numpy(am[None]).to(DEVICE),
    )
    return int(sc[0].argmax().item()) - n_ent


def main():
    t0 = time.time()
    mdl = load_ugt_v8_2()
    rng = np.random.default_rng(20261228)
    seeds = list(range(7000, 7040))  # 40 unseen episodes per world
    results = {}

    print("=== PHASE 1 BEFORE BASELINE: FROZEN UGT v8.2 ON 5 PHYSICS/GEOMETRY/TELEMETRY WORLDS ===", flush=True)
    for cls in pw.ALL_PHYSICS_ENVS:
        scores = {"ugt_v8_2": [], "greedy": [], "strong_physics": [], "random": []}
        for s in seeds:
            for mode in scores:
                env = cls(s)
                done = False
                while not done:
                    if mode == "ugt_v8_2":
                        nf, ef, pm, am = env.to_graph_v8()
                        a = pick_v8(mdl, nf, ef, pm, am)
                    elif mode == "greedy":
                        a = env.greedy_action()
                    elif mode == "strong_physics":
                        a = env.strong_solver_action()
                    else:
                        nf, _, _, am = env.to_graph_v8()
                        a = int(rng.integers(0, int(am.sum())))
                    done = env.step(a)
                scores[mode].append(env.score())

        u, g, sp, r = (np.array(scores[k]) for k in ("ugt_v8_2", "greedy", "strong_physics", "random"))
        # % of gap closed from Random -> Strong Physics
        denom = max(1e-6, float(sp.mean() - r.mean()))
        gap_closed_pct = 100.0 * float(u.mean() - r.mean()) / denom
        rec = {
            "label": cls.label,
            "ugt_v8_2_before": round(float(u.mean()), 3),
            "greedy": round(float(g.mean()), 3),
            "strong_physics_solver": round(float(sp.mean()), 3),
            "random": round(float(r.mean()), 3),
            "beats_greedy": bool(u.mean() >= g.mean() - 1e-6),
            "beats_strong_physics": bool(u.mean() >= sp.mean() - 1e-6),
            "pct_of_strong_physics_captured": round(gap_closed_pct, 1),
        }
        results[cls.name] = rec
        tag = "PASS" if rec["beats_greedy"] else "MISS"
        print(
            f"  [{tag}] {rec['label']:49s} | UGTv8.2={rec['ugt_v8_2_before']:8.3f} | "
            f"Greedy={rec['greedy']:8.3f} | StrongPhys={rec['strong_physics_solver']:8.3f} | "
            f"Rand={rec['random']:8.3f} | Cap={rec['pct_of_strong_physics_captured']:5.1f}%",
            flush=True,
        )

    summary = {
        "phase": "Phase 1 BEFORE Baseline (Frozen UGT v8.2, 14-dim/4-dim, zero physics training)",
        "beats_greedy": f"{sum(r['beats_greedy'] for r in results.values())}/5",
        "beats_strong_physics": f"{sum(r['beats_strong_physics'] for r in results.values())}/5",
        "elapsed_sec": round(time.time() - t0, 1),
        "worlds": results,
    }
    (OUT / "before_baseline_v8_2.json").write_text(json.dumps(summary, indent=2))
    print("\nSUMMARY:", json.dumps({k: v for k, v in summary.items() if k != "worlds"}, indent=2), flush=True)


if __name__ == "__main__":
    main()
