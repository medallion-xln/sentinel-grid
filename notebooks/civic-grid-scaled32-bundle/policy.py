"""Standalone frozen black-box policy bundle for Scaled-32 Civic Grid.
Zero simulator code, zero seeds, zero external dependencies beyond NumPy.
Contract: select_action(obs) -> int (strictly legal action index in 0..2*N).
"""
import hashlib, json
from pathlib import Path
import numpy as np

def _sigmoid(x):
    return 1.0 / (1.0 + np.exp(-np.clip(x, -20.0, 20.0)))

def extract_features(obs):
    est = np.clip(obs["last_report"] - obs["expected_wear"] * obs["age"], 0.0, 100.0)
    n = len(est)
    risk = (100.0 - est) / 100.0
    age = np.minimum(obs["age"] / 8.0, 1.5)
    p = obs["priority"] / 2.0
    rem = np.full(n, obs["days_left"] / 30.0)
    bud = np.full(n, obs["budget"] / max(1, obs["budget_initial"]))
    rcost = obs["repair_cost"] / 10.0
    rdays = (obs["repair_days"] > 1).astype(float)
    outage = obs["outage"].astype(float)
    unc = np.minimum(obs["age"] / 6.0, 1.0)

    # Cascading graph features (strictly from public obs["deps"])
    deps = obs["deps"].astype(float)  # deps[child, parent]
    downstream_priority = (deps.T @ obs["priority"]) / 6.0  # total child priority depending on this hub
    imminent = _sigmoid((34.0 - est) / 4.5)
    hub_cascade_risk = downstream_priority * np.maximum(outage, imminent)
    parent_at_risk = np.clip(deps @ np.maximum(outage, imminent), 0.0, 1.0)

    # 4-zone equity features
    est_avail = (~obs["outage"]).astype(float) * (~obs["in_repair"]).astype(float) * (1.0 - 0.5 * _sigmoid((28.0 - est) / 4.0))
    zones = obs["zone"]
    z_means = np.array([est_avail[zones == z].mean() for z in range(4)])
    z_max = z_means.max()
    zone_deficit = z_max - z_means[zones]
    zone_equity_gain = np.maximum(outage, imminent) * zone_deficit

    # Budget efficiency & deadline/skill backlog
    val_per_credit = (p + downstream_priority) * (100.0 - est) / (100.0 * obs["repair_cost"])
    days_to_due = obs["deadline"] - obs["day"]
    due = np.maximum(0.0, 1.0 - days_to_due / 6.0) * (~obs["completed"]).astype(float)
    urgent = ((days_to_due <= 2) & (~obs["completed"])).astype(float) + 1.5 * ((days_to_due <= 0) & (~obs["completed"])).astype(float)
    backlog = np.array([
        np.sum((obs["skill"] == obs["skill"][i]) & (~obs["completed"]) & (days_to_due <= 5)) / 5.0
        for i in range(n)
    ])

    inspect = np.column_stack([
        np.ones(n), risk, p, age, unc, downstream_priority, hub_cascade_risk,
        rem, bud, zone_deficit, (est < 48).astype(float) * unc * (p + downstream_priority), parent_at_risk
    ])
    repair = np.column_stack([
        np.ones(n), risk, p, rcost, rdays, outage, imminent, hub_cascade_risk,
        val_per_credit, zone_equity_gain, due, urgent, backlog, parent_at_risk, bud, rem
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
        q = extract_features(obs) @ w
        return int(np.argmax(np.where(obs["legal"], q, -np.inf)))
    return select_action, manifest
