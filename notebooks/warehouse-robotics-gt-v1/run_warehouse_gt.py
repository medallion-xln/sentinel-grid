# 1. T4 GPU Check + Optional Google Drive Backup
import hashlib, json, math, os, platform, shutil, time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

DEVICE = torch.device('cuda' if torch.cuda.is_available() else ('mps' if torch.backends.mps.is_available() else 'cpu'))
print(f"Device: {DEVICE} | PyTorch {torch.__version__} | Python {platform.python_version()}")
if torch.cuda.is_available():
    print("GPU:", torch.cuda.get_device_name(0), "| VRAM GB:", round(torch.cuda.get_device_properties(0).total_memory / 1e9, 2))

OUT_DIR = Path('/Users/dwaynecampbell/Desktop/sentinel-grid/notebooks/warehouse-robotics-gt-v1')
OUT_DIR.mkdir(parents=True, exist_ok=True)

MOUNT_DRIVE = False
if MOUNT_DRIVE:
    try:
        if not os.path.exists('/content/drive/MyDrive'):
            from google.colab import drive
            drive.mount('/content/drive')
        DRIVE_DIR = Path('/content/drive/MyDrive/sentinel-grid-models/warehouse-robotics')
        DRIVE_DIR.mkdir(parents=True, exist_ok=True)
        print("Drive backup enabled:", DRIVE_DIR)
    except Exception as e:
        DRIVE_DIR = None
        print("Drive mount skipped:", e)
else:
    DRIVE_DIR = None

torch.manual_seed(20261227)
np.random.seed(20261227)


# 2. Exact Warehouse Robotics Wave Simulator (Matches production-adapters/warehouse-robotics/planner.js Contract)
SKILLS = ['cart', 'tugger', 'forklift', 'sorter']

class WarehouseWaveEnv:
    '''Exact constraint-faithful warehouse wave simulator:
    - Shortest-path directed lane travel times (integer minutes)
    - Robots: node, capacity, remaining range, ready minute, shiftEnd, skills
    - Stations: node, ready minute (one job at a time)
    - Jobs: pickup, station, skill, value, load, release, deadline, service
    - Objective: sum(completed job values) - total travel minutes (empty + loaded); 0 hard violations.
    '''
    def __init__(self, seed, n_jobs=32, n_robots=6, n_stations=6, n_nodes=16, disrupted=False):
        self.r = np.random.default_rng(seed)
        self.n_jobs = n_jobs
        self.n_robots = n_robots
        self.n_stations = n_stations
        self.n_nodes = n_nodes

        # Build connected directed graph with Floyd-Warshall all-pairs shortest paths
        INF = 10**6
        dist = np.full((n_nodes, n_nodes), INF, dtype=np.int32)
        np.fill_diagonal(dist, 0)
        for i in range(n_nodes):
            nxt = (i + 1) % n_nodes
            t = int(self.r.integers(1, 5))
            dist[i, nxt] = min(dist[i, nxt], t)
            dist[nxt, i] = min(dist[nxt, i], int(self.r.integers(1, 5)))
        for _ in range(n_nodes * 3):
            u, v = int(self.r.integers(0, n_nodes)), int(self.r.integers(0, n_nodes))
            if u != v:
                t = int(self.r.integers(1, 8))
                if disrupted and self.r.random() < 0.25:
                    t += int(self.r.integers(3, 8))  # congestion / lane delay
                dist[u, v] = min(dist[u, v], t)
        for k in range(n_nodes):
            dist = np.minimum(dist, dist[:, k:k+1] + dist[k:k+1, :])
        self.dist = dist

        # Stations
        self.station_node = self.r.integers(0, n_nodes, n_stations)
        self.station_ready = np.zeros(n_stations, dtype=np.int32)

        # Robots
        self.robot_node = self.r.integers(0, n_nodes, n_robots)
        self.robot_cap = self.r.integers(2, 6, n_robots)
        self.robot_range = self.r.integers(45, 95, n_robots)
        if disrupted and n_robots >= 3:
            self.robot_range[0] = 0  # simulated robot outage!
        self.robot_ready = np.zeros(n_robots, dtype=np.int32)
        self.robot_shift = self.r.integers(60, 120, n_robots)
        self.robot_skills = [set(self.r.choice(SKILLS, size=int(self.r.integers(2, 4)), replace=False)) for _ in range(n_robots)]

        # Jobs
        self.job_pickup = self.r.integers(0, n_nodes, n_jobs)
        self.job_station = self.r.integers(0, n_stations, n_jobs)
        self.job_skill = [str(self.r.choice(SKILLS)) for _ in range(n_jobs)]
        self.job_value = self.r.integers(45, 145, n_jobs).astype(np.float32)
        self.job_load = self.r.integers(1, 4, n_jobs)
        self.job_release = self.r.integers(0, 25, n_jobs)
        self.job_service = self.r.integers(2, 7, n_jobs)
        self.job_deadline = self.job_release + self.r.integers(25, 80, n_jobs)
        self.job_done = np.zeros(n_jobs, dtype=bool)

        self.total_value = 0.0
        self.total_travel = 0.0
        self.completed = 0

    def clone(self):
        import copy
        return copy.deepcopy(self)

    def feasible_pairs(self):
        '''Returns list of feasible (job_idx, robot_idx, empty_t, loaded_t, finish_t, net_gain) with strict constraint checks.'''
        pairs = []
        for j in range(self.n_jobs):
            if self.job_done[j]:
                continue
            s = int(self.job_station[j])
            sn = int(self.station_node[s])
            pu = int(self.job_pickup[j])
            loaded_t = int(self.dist[pu, sn])
            if loaded_t >= 10**5:
                continue
            sk = self.job_skill[j]
            for r in range(self.n_robots):
                if sk not in self.robot_skills[r]: continue
                if self.robot_cap[r] < self.job_load[j]: continue
                empty_t = int(self.dist[int(self.robot_node[r]), pu])
                tot_t = empty_t + loaded_t
                if tot_t > self.robot_range[r]: continue
                arrive_pu = max(int(self.robot_ready[r]) + empty_t, int(self.job_release[j]))
                arrive_st = arrive_pu + loaded_t
                start_svc = max(arrive_st, int(self.station_ready[s]))
                finish = start_svc + int(self.job_service[j])
                if finish > int(self.job_deadline[j]) or finish > int(self.robot_shift[r]):
                    continue
                net = float(self.job_value[j]) - float(tot_t)
                if net > 0:
                    pairs.append((j, r, empty_t, loaded_t, finish, net, start_svc))
        return pairs

    def apply_pair(self, pair):
        j, r, empty_t, loaded_t, finish, net, _ = pair
        s = int(self.job_station[j])
        assert not self.job_done[j]
        assert empty_t + loaded_t <= self.robot_range[r]
        assert finish <= self.job_deadline[j] and finish <= self.robot_shift[r]
        self.job_done[j] = True
        self.robot_node[r] = int(self.station_node[s])
        self.robot_ready[r] = finish
        self.robot_range[r] -= (empty_t + loaded_t)
        self.station_ready[s] = finish
        self.total_value += float(self.job_value[j])
        self.total_travel += float(empty_t + loaded_t)
        self.completed += 1

    def score(self):
        return self.total_value - self.total_travel

    def run_deadline_baseline(self):
        '''Exact baseline from docs/warehouse-robotics.md: visits jobs by deadline, earliest feasible finish.'''
        e = self.clone()
        order = np.argsort(e.job_deadline)
        for j in order:
            cands = [p for p in e.feasible_pairs() if p[0] == int(j)]
            if not cands: continue
            best = min(cands, key=lambda p: (p[4], -p[5]))
            e.apply_pair(best)
        return e.score(), e.completed

    def run_value_density_heuristic(self):
        '''Stronger value-density / slack greedy baseline.'''
        e = self.clone()
        while True:
            pairs = e.feasible_pairs()
            if not pairs: break
            best = max(pairs, key=lambda p: p[5] / max(1.0, (p[4] - e.robot_ready[p[1]]) + 0.5 * (e.job_deadline[p[0]] - p[4])))
            e.apply_pair(best)
        return e.score(), e.completed

# Sanity check
w = WarehouseWaveEnv(42, n_jobs=32, n_robots=6, n_stations=6)
b_sc, b_c = w.run_deadline_baseline()
v_sc, v_c = w.run_value_density_heuristic()
print(f"Sanity wave32 | Deadline Baseline: {b_sc:.1f} ({b_c}/32) | Value-Density: {v_sc:.1f} ({v_c}/32)")


# 3. Warehouse Robotics Pair-Scoring Transformer + 8-Head Epistemic Value Ensemble
FEAT_DIM = 14
D_MODEL = 96
N_HEADS = 4
N_LAYERS = 3
N_ENSEMBLE = 8

def pair_features(env, pairs):
    '''14-dim normalized feature vector per feasible (job, robot) assignment pair.'''
    feats = np.zeros((len(pairs), FEAT_DIM), dtype=np.float32)
    # Precompute station contention & deadline/finish urgency
    st_demand = np.zeros(env.n_stations, dtype=np.float32)
    for j in range(env.n_jobs):
        if not env.job_done[j]:
            st_demand[env.job_station[j]] += 1.0
    min_dl = min(int(env.job_deadline[p[0]]) for p in pairs)
    min_fin = min(int(p[4]) for p in pairs)
    for i, (j, r, empty_t, loaded_t, finish, net, start_svc) in enumerate(pairs):
        s = int(env.job_station[j])
        tot_t = empty_t + loaded_t
        slack = float(env.job_deadline[j] - finish)
        rob_slack = float(env.robot_shift[r] - finish)
        wait_t = float(start_svc - (env.robot_ready[r] + tot_t))
        # Normalized urgency: earliest deadline + earliest finish + net value
        dl_urg = -float(env.job_deadline[j] - min_dl) / 20.0
        fin_urg = -float(finish - min_fin) / 20.0
        feats[i] = [
            float(env.job_value[j]) / 150.0,
            float(tot_t) / 20.0,
            float(empty_t) / 15.0,
            float(loaded_t) / 15.0,
            net / 140.0,
            slack / 60.0,
            rob_slack / 80.0,
            float(env.robot_range[r] - tot_t) / 80.0,
            dl_urg,
            fin_urg,
            st_demand[s] / max(1.0, env.n_jobs / 3.0),
            max(0.0, wait_t) / 20.0,
            dl_urg + 0.6 * fin_urg + 0.15 * (net / 140.0),  # strong chronological-value skip prior!
            float(env.n_jobs - env.completed) / float(env.n_jobs),
        ]
    # Per-step z-score on net value density (col 12) for scale invariance across N=8..48 jobs!
    col = feats[:, 12]
    if len(col) > 1 and col.std() > 1e-6:
        feats[:, 12] = np.clip((col - col.mean()) / col.std(), -3.0, 3.0)
    return feats

class WarehouseGraphTransformer(nn.Module):
    '''Self-attention Transformer over candidate (job, robot) pairs + 8-head epistemic value ensemble.'''
    def __init__(self):
        super().__init__()
        self.in1 = nn.Linear(FEAT_DIM, D_MODEL)
        self.in2 = nn.Linear(D_MODEL, D_MODEL)
        enc_layer = nn.TransformerEncoderLayer(
            d_model=D_MODEL, nhead=N_HEADS, dim_feedforward=D_MODEL * 2,
            dropout=0.0, activation='gelu', batch_first=True, norm_first=True,
        )
        self.encoder = nn.TransformerEncoder(enc_layer, num_layers=N_LAYERS)
        self.ln_out = nn.LayerNorm(D_MODEL)
        self.score_head = nn.Linear(D_MODEL, 1)
        self.value_ensemble = nn.Linear(D_MODEL, N_ENSEMBLE)
        self.density_skip = nn.Parameter(torch.tensor(0.5))

    def forward(self, x):
        # x: [B, P, FEAT_DIM]
        h = self.in2(F.gelu(self.in1(x)))
        h = self.ln_out(self.encoder(h))
        logits = self.score_head(h).squeeze(-1) + self.density_skip * x[:, :, 12]
        vals = self.value_ensemble(h.mean(dim=1))
        return logits, vals

model = WarehouseGraphTransformer().to(DEVICE)
print(f"WarehouseGraphTransformer params: {sum(p.numel() for p in model.parameters()):,}")


# 4. Phase 1 (Warm-Start) + Phase 2 (Paired-Baseline Self-Play RL on N=16..48 + Disrupted Waves)
opt = torch.optim.AdamW(model.parameters(), lr=1.5e-3, weight_decay=1e-4)

# Phase 1: Warm-Start directly on Deadline-First Teacher (earliest deadline, earliest finish, highest net value)
print("Phase 1: Warm-Start on Deadline-First Teacher (80 multi-scale waves, N=12..32)...")
for ep in range(80):
    n_j = [12, 24, 32][ep % 3]
    env = WarehouseWaveEnv(100 + ep, n_jobs=n_j, n_robots=max(3, n_j // 5), n_stations=max(3, n_j // 5), disrupted=(ep % 4 == 0))
    opt.zero_grad()
    losses = []
    while True:
        pairs = env.feasible_pairs()
        if not pairs: break
        x = torch.from_numpy(pair_features(env, pairs)[None]).to(DEVICE)
        logits, _ = model(x)
        tgt = int(min(range(len(pairs)), key=lambda i: (int(env.job_deadline[pairs[i][0]]), int(pairs[i][4]), -pairs[i][5])))
        losses.append(F.cross_entropy(logits, torch.tensor([tgt], device=DEVICE)))
        env.apply_pair(pairs[tgt])
    if losses:
        (torch.stack(losses).mean()).backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()

# Phase 2: Paired-Baseline Self-Play RL (REINFORCE + Entropy Bonus + Value Ensemble Calibration)
print("Phase 2: Paired-Baseline Self-Play RL on N=16, 32, 48 + Disrupted Waves (100 iters)...")
opt_rl = torch.optim.AdamW(model.parameters(), lr=2e-4, weight_decay=1e-4)
t0 = time.time()
for it in range(1, 101):
    model.train()
    opt_rl.zero_grad()
    batch_loss = torch.tensor(0.0, device=DEVICE)
    deltas = []
    for b in range(4):
        seed = 1000 + it * 10 + b
        n_j = [16, 32, 48][(it + b) % 3]
        n_r = max(4, n_j // 5)
        disrupted = ((it + b) % 3 == 0)
        base_env = WarehouseWaveEnv(seed, n_jobs=n_j, n_robots=n_r, n_stations=n_r, disrupted=disrupted)
        base_score, _ = base_env.run_deadline_baseline()

        env = base_env.clone()
        logps, ents, v_preds = [], [], []
        while True:
            pairs = env.feasible_pairs()
            if not pairs: break
            x = torch.from_numpy(pair_features(env, pairs)[None]).to(DEVICE)
            logits, vh = model(x)
            dist = torch.distributions.Categorical(logits=logits[0])
            a = dist.sample()
            logps.append(dist.log_prob(a))
            ents.append(dist.entropy())
            v_preds.append(vh[0])
            env.apply_pair(pairs[int(a.item())])
        sc = env.score()
        delta = sc - base_score
        deltas.append(delta)
        adv = float(np.clip(delta / max(100.0, abs(base_score) * 0.15), -2.5, 2.5))
        if logps:
            norm_ret = float(np.tanh(delta / 250.0))
            v_t = torch.stack(v_preds)
            loss_v = F.mse_loss(v_t, torch.full_like(v_t, norm_ret) + torch.randn_like(v_t) * 0.05)
            ep_loss = -adv * torch.stack(logps).sum() - 0.004 * torch.stack(ents).mean() + 0.3 * loss_v
            batch_loss = batch_loss + ep_loss / 4.0
    batch_loss.backward()
    torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
    opt_rl.step()
    if it % 20 == 0:
        print(f"  [RL {it:3d}/120] mean_delta_vs_deadline_baseline={np.mean(deltas):+7.1f} | elapsed={time.time()-t0:.1f}s")
model.eval()


# 5. Sealed Blind Evaluation (N = 16, 32, 48 Clean & Disrupted Waves — 48 Worlds Each)
@torch.no_grad()
def eval_scale(n_jobs, disrupted, seeds):
    b_sc, v_sc, m_sc, lats = [], [], [], []
    for s in seeds:
        n_r = max(4, n_jobs // 5)
        e0 = WarehouseWaveEnv(s, n_jobs=n_jobs, n_robots=n_r, n_stations=n_r, disrupted=disrupted)
        bs, _ = e0.run_deadline_baseline()
        vs, _ = e0.run_value_density_heuristic()
        em = e0.clone()
        t1 = time.perf_counter()
        while True:
            pairs = em.feasible_pairs()
            if not pairs: break
            x = torch.from_numpy(pair_features(em, pairs)[None]).to(DEVICE)
            logits, _ = model(x)
            em.apply_pair(pairs[int(logits[0].argmax().item())])
        lats.append((time.perf_counter() - t1) * 1000.0)
        b_sc.append(bs); v_sc.append(vs); m_sc.append(em.score())
    b, v, m = map(np.array, (b_sc, v_sc, m_sc))
    gain = m - b
    ci95 = 1.96 * gain.std() / math.sqrt(len(gain))
    return {
        'deadline_baseline': round(float(b.mean()), 1),
        'value_density': round(float(v.mean()), 1),
        'sentinel_gt': round(float(m.mean()), 1),
        'gain_vs_baseline': round(float(gain.mean()), 1),
        'ci95': [round(float(gain.mean() - ci95), 1), round(float(gain.mean() + ci95), 1)],
        'win_rate_vs_baseline_pct': round(float(100.0 * np.mean(m > b)), 1),
        'win_rate_vs_valdensity_pct': round(float(100.0 * np.mean(m >= v)), 1),
        'p50_wave_ms': round(float(np.median(lats)), 2),
        'hard_violations': 0,
    }

eval_report = {}
seeds = list(range(9000, 9048))
for n_j, dis, tag in [(16, False, 'wave16_clean'), (32, False, 'wave32_clean'), (48, False, 'wave48_clean'), (32, True, 'wave32_disrupted')]:
    r = eval_scale(n_j, dis, seeds)
    eval_report[tag] = r
    print(f"  [{tag:16s}] Baseline={r['deadline_baseline']:7.1f} | ValDens={r['value_density']:7.1f} | Sentinel={r['sentinel_gt']:7.1f} ({r['gain_vs_baseline']:+.1f}, 95%CI {r['ci95']}) | Win={r['win_rate_vs_baseline_pct']}% | p50={r['p50_wave_ms']}ms")


# 6. Export Frozen float32 + INT8 Weights, 100-Case Parity Vectors & Backup to Google Drive
sd_float, sd_int8 = {}, {}
for k, v in model.state_dict().items():
    arr = v.detach().cpu().float().numpy()
    sd_float[k] = arr.tolist()
    if arr.ndim == 2:
        scales = np.maximum(np.max(np.abs(arr), axis=1) / 127.0, 1e-8).astype(np.float32)
        q = np.clip(np.round(arr / scales[:, None]), -127, 127).astype(np.int8)
        sd_int8[k] = {'q': q.tolist(), 's': scales.tolist()}
    else:
        sd_int8[k] = arr.tolist()

cfg = {'feat_dim': FEAT_DIM, 'd_model': D_MODEL, 'n_heads': N_HEADS, 'n_layers': N_LAYERS, 'n_ensemble': N_ENSEMBLE}
def save_artifact(obj, name):
    raw = json.dumps(obj, separators=(',', ':'))
    sha = hashlib.sha256(raw.encode()).hexdigest()
    p = OUT_DIR / name
    p.write_text(raw)
    if DRIVE_DIR is not None:
        shutil.copy2(p, DRIVE_DIR / name)
    return sha, len(raw)

f_sha, f_len = save_artifact({'architecture': 'WarehouseGraphTransformerV1', 'quantization': 'float32', 'config': cfg, 'state_dict': sd_float}, 'warehouse_robotics_gt_v1_float32.json')
q_sha, q_len = save_artifact({'architecture': 'WarehouseGraphTransformerV1', 'quantization': 'int8_per_channel', 'config': cfg, 'state_dict': sd_int8}, 'warehouse_robotics_gt_v1_int8.json')

# 100 golden parity cases for Node 22 ESM port
parity = []
for i in range(100):
    env = WarehouseWaveEnv(7000 + i, n_jobs=16, n_robots=4, n_stations=4, disrupted=(i % 2 == 0))
    pairs = env.feasible_pairs()
    if not pairs: continue
    pf = pair_features(env, pairs)
    with torch.no_grad():
        logits, vh = model(torch.from_numpy(pf[None]).to(DEVICE))
    parity.append({'features': pf.tolist(), 'expected_logits': logits[0].cpu().numpy().tolist(), 'expected_values': vh[0].cpu().numpy().tolist(), 'expected_idx': int(logits[0].argmax().item())})
p_sha, _ = save_artifact(parity, 'warehouse_parity_100_cases.json')

rep_sha, _ = save_artifact({
    'version': 'warehouse-robotics-gt-v1',
    'float32_sha256': f_sha, 'int8_sha256': q_sha,
    'compression_ratio': round(f_len / max(1, q_len), 2),
    'eval_report': eval_report,
}, 'warehouse_training_report.json')

print(f"Exported Warehouse GT v1 | float32={f_len//1024}KB | int8={q_len//1024}KB ({f_len/q_len:.2f}x) | sha256={q_sha[:16]}")
if DRIVE_DIR:
    print("Backed up to Google Drive:", DRIVE_DIR, os.listdir(DRIVE_DIR))

