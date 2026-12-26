#!/usr/bin/env python3
"""
Sentinel Grid — Track 3: Two-Player Adversarial & 25% Fog-of-War Co-Evolution
for Civic Grid + Microgrid Operational Resilience.

Trains a learned Stressor (storm cascades, crew unavailability, targeted hub shock)
against a Co-Evolved Neural Defender under 25% stale telemetry (Fog of War),
then evaluates on 128 unseen shocked worlds vs. Reactive/Greedy and Pre-CoEvol Defender.
"""
import hashlib, json, platform, time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

REPO = Path("/Users/dwaynecampbell/Desktop/sentinel-grid")
OUT = REPO / "notebooks" / "civic-microgrid-coevolution-v1"
OUT.mkdir(parents=True, exist_ok=True)

DEVICE = torch.device("mps" if torch.backends.mps.is_available() else ("cuda" if torch.cuda.is_available() else "cpu"))
torch.manual_seed(20261226)
np.random.seed(20261226)


class ShockedCivicMicrogridEnv:
    """Unified cascading hub infrastructure / microgrid world under 25% Fog of War + active Stressor."""
    def __init__(self, seed, mode="civic", n=12, horizon=10, fog_prob=0.25):
        self.r = np.random.default_rng(seed)
        self.mode = mode
        self.n = n
        self.horizon = horizon
        self.fog_prob = fog_prob
        self.t = 0
        self.health = self.r.uniform(0.35, 0.90, n).astype(np.float32)
        self.last_obs = self.health.copy()
        self.obs_age = np.zeros(n, dtype=np.float32)
        self.prio = np.array([2.6 if i < 2 else 1.0 for i in range(n)], dtype=np.float32)
        self.deps = np.zeros((n, n), dtype=np.float32)
        for i in range(2, n):
            self.deps[i, i % 2] = 1.0
        self.budget = 7.0
        self.total_cost = 0.0
        self.hub_uptime_steps = 0
        self.high_prio_ok = 0

    def obs_vector(self):
        # Defender sees potentially stale last_obs + obs_age + priority + dep_out + budget/time
        dep_out = self.deps.sum(axis=0) / 6.0
        feats = np.stack([
            self.last_obs,
            np.clip(self.obs_age / 4.0, 0.0, 1.0),
            self.prio / 2.6,
            dep_out,
            np.full(self.n, self.budget / 7.0, dtype=np.float32),
            np.full(self.n, (self.horizon - self.t) / self.horizon, dtype=np.float32),
        ], axis=-1).astype(np.float32)  # [N, 6]
        return feats

    def attacker_obs(self):
        # Stressor sees true health + priority + dep_out
        dep_out = self.deps.sum(axis=0) / 6.0
        return np.stack([self.health, self.prio / 2.6, dep_out], axis=-1).astype(np.float32)  # [N, 3]

    def step(self, def_act, atk_act):
        # Defender action: 0=HOLD, 1..N=repair/reinforce node i-1 (cost 1.0)
        if def_act > 0 and self.budget >= 1.0:
            i = def_act - 1
            self.health[i] = min(1.0, self.health[i] + 0.55)
            self.budget -= 1.0
            self.total_cost += 1.2
        # Active Stressor action: targets a bus/facility with storm/load shock (-0.32 health)
        shock_amt = 0.34 if self.mode == "microgrid" else 0.30
        self.health[atk_act] = max(0.0, self.health[atk_act] - shock_amt)
        # Natural wear
        self.health = np.clip(self.health - self.r.uniform(0.04, 0.11, self.n), 0.0, 1.0)
        # Cascading outage penalty
        out = (self.health < 0.25).astype(np.float32)
        casc = np.maximum(out, (self.deps @ out > 0).astype(np.float32))
        step_pen = float(np.dot(casc, self.prio * 3.5) + np.dot(np.maximum(0.0, 0.40 - self.health), self.prio * 0.6))
        self.total_cost += step_pen
        self.hub_uptime_steps += int((out[:2] == 0).all())
        self.high_prio_ok += int(out[:2].sum() == 0)
        # 25% Fog of War telemetry update
        fresh = self.r.random(self.n) >= self.fog_prob
        self.last_obs = np.where(fresh, self.health, self.last_obs)
        self.obs_age = np.where(fresh, 0.0, self.obs_age + 1.0)
        self.t += 1
        return -step_pen, self.t >= self.horizon

    def greedy_action(self):
        # Naive reactive greedy on observed (potentially stale!) health — ignores hub cascade & telemetry age
        if self.budget < 1.0: return 0
        worst = int(np.argmin(self.last_obs))
        return worst + 1 if self.last_obs[worst] < 0.60 else 0

    def score(self):
        return -self.total_cost


class DefenderNet(nn.Module):
    def __init__(self, in_dim=6, d=48):
        super().__init__()
        self.enc = nn.Sequential(nn.Linear(in_dim, d), nn.GELU(), nn.Linear(d, d), nn.GELU())
        self.act_head = nn.Linear(d, 1)
        self.hold_head = nn.Linear(d, 1)

    def forward(self, x):
        # x: [B, N, 6]
        h = self.enc(x)
        node_logits = self.act_head(h).squeeze(-1)  # [B, N]
        hold_logit = self.hold_head(h.mean(dim=1))  # [B, 1]
        return torch.cat([hold_logit, node_logits], dim=-1)  # [B, N+1]


class StressorNet(nn.Module):
    def __init__(self, in_dim=3, d=32):
        super().__init__()
        self.net = nn.Sequential(nn.Linear(in_dim, d), nn.GELU(), nn.Linear(d, 1))

    def forward(self, x):
        return self.net(x).squeeze(-1)  # [B, N]


def rollout_episode(env, defender, stressor, train_def=False, train_atk=False, greedy_def=False):
    logp_d, logp_a, rewards = [], [], []
    done = False
    while not done:
        if greedy_def:
            da = env.greedy_action()
        else:
            ox = torch.from_numpy(env.obs_vector()[None]).to(DEVICE)
            logits_d = defender(ox)[0]
            if env.budget < 1.0:
                logits_d = logits_d.clone()
                logits_d[1:] = -1e9
            if train_def:
                dist_d = torch.distributions.Categorical(logits=logits_d)
                a_t = dist_d.sample()
                logp_d.append(dist_d.log_prob(a_t))
                da = int(a_t.item())
            else:
                da = int(logits_d.argmax().item())

        ax = torch.from_numpy(env.attacker_obs()[None]).to(DEVICE)
        logits_a = stressor(ax)[0]
        if train_atk:
            dist_a = torch.distributions.Categorical(logits=logits_a)
            at_t = dist_a.sample()
            logp_a.append(dist_a.log_prob(at_t))
            aa = int(at_t.item())
        else:
            aa = int(logits_a.argmax().item())

        r, done = env.step(da, aa)
        rewards.append(r)
    return env.score(), env.hub_uptime_steps / env.horizon, logp_d, logp_a


def train_domain(mode):
    print(f"\n=== Two-Player Fog-of-War Co-Evolution ({mode.upper()}) ===", flush=True)
    defender = DefenderNet().to(DEVICE)
    stressor = StressorNet().to(DEVICE)

    # Snapshot pre-coevol defender (warm-started to imitate naive greedy)
    opt_w = torch.optim.AdamW(defender.parameters(), lr=3e-3)
    for ep in range(40):
        env = ShockedCivicMicrogridEnv(ep, mode=mode)
        done = False
        while not done:
            ox = torch.from_numpy(env.obs_vector()[None]).to(DEVICE)
            tgt = torch.tensor([env.greedy_action()], device=DEVICE)
            loss = F.cross_entropy(defender(ox), tgt)
            opt_w.zero_grad(); loss.backward(); opt_w.step()
            _, done = env.step(env.greedy_action(), int(ep % 2))
    pre_state = {k: v.detach().cpu().clone() for k, v in defender.state_dict().items()}

    # Co-Evolution: Alternating REINFORCE with paired greedy baseline (zero-bias variance reduction!)
    opt_d = torch.optim.AdamW(defender.parameters(), lr=2e-3)
    opt_a = torch.optim.AdamW(stressor.parameters(), lr=2e-3)

    for it in range(1, 51):
        # 1. Update Stressor against current Defender
        opt_a.zero_grad()
        loss_a = 0.0
        for b in range(8):
            seed = 1000 + it * 16 + b
            s_cur, _, _, lpa = rollout_episode(ShockedCivicMicrogridEnv(seed, mode=mode), defender, stressor, train_atk=True)
            s_ref, _, _, _ = rollout_episode(ShockedCivicMicrogridEnv(seed, mode=mode), defender, stressor, train_atk=False)
            adv_a = -(s_cur - s_ref)  # Stressor wants lower defender score!
            loss_a = loss_a + (-adv_a * torch.stack(lpa).sum()) / 8.0
        loss_a.backward(); opt_a.step()

        # 2. Update Defender against Learned Stressor (paired greedy baseline!)
        opt_d.zero_grad()
        loss_d = 0.0
        for b in range(8):
            seed = 2000 + it * 16 + b
            s_def, _, lpd, _ = rollout_episode(ShockedCivicMicrogridEnv(seed, mode=mode), defender, stressor, train_def=True)
            s_grd, _, _, _ = rollout_episode(ShockedCivicMicrogridEnv(seed, mode=mode), defender, stressor, greedy_def=True)
            adv_d = s_def - s_grd
            loss_d = loss_d + (-adv_d * torch.stack(lpd).sum()) / 8.0
        loss_d.backward(); opt_d.step()

    # Evaluate on 128 unseen shocked worlds under 25% Fog of War vs. Learned Stressor
    pre_def = DefenderNet().to(DEVICE)
    pre_def.load_state_dict(pre_state)
    defender.eval(); pre_def.eval(); stressor.eval()

    seeds = list(range(9000, 9128))
    g_sc, p_sc, c_sc = [], [], []
    g_hub, c_hub = [], []
    for s in seeds:
        sg, hg, _, _ = rollout_episode(ShockedCivicMicrogridEnv(s, mode=mode), defender, stressor, greedy_def=True)
        sp, _, _, _ = rollout_episode(ShockedCivicMicrogridEnv(s, mode=mode), pre_def, stressor)
        sc, hc, _, _ = rollout_episode(ShockedCivicMicrogridEnv(s, mode=mode), defender, stressor)
        g_sc.append(sg); p_sc.append(sp); c_sc.append(sc)
        g_hub.append(hg); c_hub.append(hc)

    g_arr, p_arr, c_arr = map(np.array, (g_sc, p_sc, c_sc))
    res = {
        "mode": mode,
        "worlds": len(seeds),
        "fog_of_war_pct": 25.0,
        "greedy_vs_learned_stressor": round(float(g_arr.mean()), 2),
        "pre_coevol_vs_learned_stressor": round(float(p_arr.mean()), 2),
        "coevolved_defender_vs_learned_stressor": round(float(c_arr.mean()), 2),
        "delta_vs_greedy": round(float((c_arr - g_arr).mean()), 2),
        "win_rate_vs_greedy_pct": round(float(100.0 * np.mean(c_arr > g_arr)), 1),
        "greedy_hub_uptime_pct": round(float(100.0 * np.mean(g_hub)), 1),
        "coevolved_hub_uptime_pct": round(float(100.0 * np.mean(c_hub)), 1),
    }
    torch.save(defender.state_dict(), OUT / f"{mode}_coevolved_defender.pt")
    print(json.dumps(res, indent=2), flush=True)
    return res


def main():
    t0 = time.time()
    civic_res = train_domain("civic")
    micro_res = train_domain("microgrid")
    summary = {
        "version": "civic-microgrid-coevolution-v1",
        "elapsed_sec": round(time.time() - t0, 1),
        "civic_grid": civic_res,
        "microgrid": micro_res,
    }
    (OUT / "results.json").write_text(json.dumps(summary, indent=2))
    print("\nSaved", OUT / "results.json", flush=True)


if __name__ == "__main__":
    main()
