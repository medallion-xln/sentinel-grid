"""Standalone Frozen External Evaluator Kit — Civic Grid SLA-Constrained V2 Policy.
Zero simulator code, zero seeds, zero external dependencies beyond NumPy.
Contract: select_action(obs) -> int (strictly legal action in 0..2*N).
          top_k_repairs(obs, k=3) -> list[int] (top-K legal facility indices for hybrid verification).
"""
import hashlib, json
from pathlib import Path
import numpy as np

def _sigmoid(x):
    return 1.0 / (1.0 + np.exp(-np.clip(x, -20.0, 20.0)))

def extract_features_v2(obs):
    est = np.clip(obs["last_report"] - obs["expected_wear"] * obs["age"], 0.0, 100.0)
    n = len(est)
    risk = (100.0 - est) / 100.0
    age = np.minimum(obs["age"] / 8.0, 1.5)
    p = obs["priority"] / 2.0
    rem = np.full(n, obs["days_left"] / 30.0)
    bud = np.full(n, obs["budget"] / max(1, obs["budget_initial"]))
    eff_rc = obs.get("effective_repair_cost", obs["repair_cost"]).astype(float)
    rcost = eff_rc / 12.0
    rdays = (obs["repair_days"] > 1).astype(float)
    outage = obs["outage"].astype(float)
    unc = np.minimum(obs["age"] / 6.0, 1.0)

    # Cascading graph features
    deps = obs["deps"].astype(float)
    downstream_prio = (deps.T @ obs["priority"]) / 6.0
    imminent = _sigmoid((35.0 - est) / 4.5)
    hub_cascade_risk = downstream_prio * np.maximum(outage, imminent)
    parent_at_risk = np.clip(deps @ np.maximum(outage, imminent), 0.0, 1.0)

    # NEW V2 SLA features:
    # (a) Preventive window: asset is NOT yet in outage (cond >= 25), but est is in [25, 44] -> avoids 1.5x emergency surcharge!
    preventive_window = ((~obs["outage"]) & (est <= 44.0)).astype(float) * _sigmoid((40.0 - est) / 5.0)
    surcharge_saved = preventive_window * (0.5 * obs["repair_cost"] / 10.0)

    # (b) High-priority deadline urgency (separates hubs + top-quartile priority deadlines from low-priority)
    q75 = np.quantile(obs["priority"], 0.75)
    is_high_prio = ((downstream_prio > 0) | (obs["priority"] >= q75)).astype(float)
    days_to_due = obs["deadline"] - obs["day"]
    due_ramp = np.maximum(0.0, 1.0 - days_to_due / 6.0) * (~obs["completed"]).astype(float)
    high_prio_due_urgent = is_high_prio * (~obs["completed"]).astype(float) * (
        ((days_to_due <= 3).astype(float)) + 1.5 * ((days_to_due <= 1).astype(float))
    )

    # (c) 4-zone equity lag (uses actual outage + preventive risk)
    est_avail = (~obs["outage"]).astype(float) * (~obs["in_repair"]).astype(float) * (1.0 - 0.4 * imminent)
    zones = obs["zone"]
    z_means = np.array([est_avail[zones == z].mean() for z in range(4)])
    zone_deficit = z_means.max() - z_means[zones]
    zone_equity_gain = np.maximum(outage, preventive_window) * zone_deficit

    val_per_credit = (p + downstream_prio) * (100.0 - est) / (100.0 * eff_rc)

    inspect = np.column_stack([
        np.ones(n), risk, p, age, unc, downstream_prio, hub_cascade_risk,
        rem, bud, zone_deficit, (est < 48).astype(float) * unc * (p + downstream_prio), parent_at_risk
    ])
    repair = np.column_stack([
        np.ones(n), risk, p, rcost, rdays, outage, imminent, hub_cascade_risk,
        preventive_window, surcharge_saved, high_prio_due_urgent, due_ramp,
        val_per_credit, zone_equity_gain, parent_at_risk, bud
    ])
    feats = np.zeros((1 + 2 * n, 28))
    feats[1:n + 1, :12] = inspect
    feats[n + 1:, 12:] = repair
    return feats

def load_bundle(bundle_dir):
    bundle_dir = Path(bundle_dir)
    manifest = json.loads((bundle_dir / "manifest.json").read_text())
    w_bytes = (bundle_dir / "weights.json").read_bytes()
    p_bytes = (bundle_dir / "policy.py").read_bytes()
    assert hashlib.sha256(w_bytes).hexdigest() == manifest["weights_sha256"], "weights.json SHA-256 mismatch"
    assert hashlib.sha256(p_bytes).hexdigest() == manifest["policy_sha256"], "policy.py SHA-256 mismatch"
    w = np.array(json.loads(w_bytes.decode())["weights"], dtype=float)
    w.flags.writeable = False

    def select_action(obs):
        q = extract_features_v2(obs) @ w
        return int(np.argmax(np.where(obs["legal"], q, -np.inf)))

    def top_k_repairs(obs, k=3):
        n = len(obs["last_report"])
        q = extract_features_v2(obs) @ w
        rep_q = np.where(obs["legal"][n + 1:], q[n + 1:], -np.inf)
        idx = np.argsort(-rep_q)
        return [int(i) for i in idx[:k] if np.isfinite(rep_q[i])]

    return select_action, top_k_repairs, manifest
