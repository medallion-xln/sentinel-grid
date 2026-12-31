#!/usr/bin/env python3
"""
Sentinel Grid -> Cinema Grid Engine Zero-Shot World Director (Colab Tesla T4)
=============================================================================
Trains a component-level multi-head neural director on Transform Milo, Explore 25/100,
and Multi-Grid prompts (Enterprise, Warehouse, Civic, ZekNova, AOE, Cyber, Cinema) to
compile ANY unseen prompt zero-shot into a complete executable Cinema Grid Engine bundle:
  1. camera_mode     (5 classes: isometric_34, wide_tracking, orbital_overview, diorama_hero, street_cutaway)
  2. motion_brick    (6 families: bounce_hop, orbit_float, convection_plume, wave_lattice, patrol_convoy, cinematic_dolly)
  3. physics_mode    (4 classes: jolt_rigid_body, jolt_vehicle_crowd, living_district_agents, kinematic_showcase)
  4. lighting_mood   (5 classes: twilight, golden_hour, cyber_night, misty_dawn, desert_noon)
  5. render_pipeline (4 classes: qwen_image_to_threejs, qwen_image_to_wan22, qwen_image_to_ltx25, local_pbr_isometric)

STRICT ZERO-SHOT DISCIPLINE:
  - Training set: Transform Milo + Explore ideas + Multi-Grid prompts (augmented by general
    structural phrasing only — NEVER touching the held-out zero-shot evaluation prompts).
  - Test set: 25 completely unseen zero-shot prompts across unfamiliar worlds & cross-grid
    combinations (0% overlap, verified by SHA-256 disjointness check).
  - Preserves frozen Sentinel Grid v0.1.4 and all 8/8 adapter locks untouched.
"""

import hashlib
import json
import re
import time
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

SEED = 42
HASH_DIM = 512

CAMERA_CLASSES = ["isometric_34", "wide_tracking", "orbital_overview", "diorama_hero", "street_cutaway"]
MOTION_CLASSES = ["bounce_hop", "orbit_float", "convection_plume", "wave_lattice", "patrol_convoy", "cinematic_dolly"]
PHYSICS_CLASSES = ["jolt_rigid_body", "jolt_vehicle_crowd", "living_district_agents", "kinematic_showcase"]
LIGHT_CLASSES = ["twilight", "golden_hour", "cyber_night", "misty_dawn", "desert_noon"]
RENDER_CLASSES = ["qwen_image_to_threejs", "qwen_image_to_wan22", "qwen_image_to_ltx25", "local_pbr_isometric"]

# Training corpus grounded in Transform Milo, Explore 25/100, and all 8 Sentinel Grids
TRAIN_SEEDS = [
    # Transform Milo
    ("Transform Milo into a white rabbit with long pink-lined ears that bounce when he hops in a misty dawn forest with 16 rebounding petals", 3, 0, 0, 3, 0),
    ("Transform Milo into a floating blue teapot with gold handle in a sunny kitchen with 36 rising steam puffs and gentle convection", 3, 2, 3, 1, 0),
    ("Transform Milo into an angular amethyst golem wearing a golden crown in a crystal cave at sunset with 36 rippling lattice crystals", 3, 3, 3, 1, 0),
    ("Transform Milo into a glowing cyber fox patrolling neon rain rooftops with bouncing energy orbs", 1, 0, 0, 2, 1),
    ("Transform Milo into a silver owl gliding in slow orbital circles over a twilight bamboo canopy", 1, 1, 3, 0, 2),
    ("Transform Milo into a brass clockwork crab scuttling across sunlit desert dunes with rising heat shimmer", 3, 2, 0, 4, 0),
    ("Transform Milo into a coral reef fish swimming in a glowing schooling wave across an ocean cove at dawn", 1, 3, 3, 3, 2),
    ("Transform Milo into a miniature steam locomotive chugging along a snowy mountain loop with rising smoke plumes", 0, 2, 1, 0, 1),
    # Explore 25 / 100 ideas
    ("Play Lunar salvage: recover five power cores on an orbital crater field and fly back to the landing pad under neon beacon light", 2, 1, 0, 2, 3),
    ("Underground rail dispatch: switch freight tracks and guide cargo trains across a glowing subterranean tunnel grid", 0, 4, 1, 2, 3),
    ("Pirate treasure archipelago: sail between sunlit tropical islands and dodge reef whirlpools", 2, 3, 1, 4, 1),
    ("Snowboard alpine trail: carve downhill through misty dawn slalom gates with rigid snow bounce", 1, 0, 0, 3, 1),
    ("Lost temple sunstone ruins: guide an explorer across desert stone platforms at golden hour", 0, 5, 0, 1, 0),
    ("Rooftop cyber parkour: leap across neon-lit city towers at night with dynamic gravity", 1, 0, 0, 2, 1),
    ("Coral divers reef: dive between glowing sea fans and pearl buoys in sunlit turquoise water", 1, 3, 3, 3, 2),
    ("Orbital explorer station: dock shuttle pods around a rotating ring habitat in deep space", 2, 1, 0, 2, 3),
    ("Clockwork brass maze: shift rotating gear walls inside a warm lantern-lit workshop", 0, 3, 0, 1, 3),
    ("Cyber courier downtown: weave hoverbikes through neon traffic lanes to deliver urgent parcels", 4, 4, 1, 2, 1),
    # All Sentinel Grids (Enterprise, Warehouse, Civic, ZekNova, AOE, Cyber, Cinema)
    ("Enterprise Grid: simulate annual supply chain fulfillment across regional factories, overtime shifts, and highway freight routes", 0, 4, 1, 4, 3),
    ("Warehouse Grid: coordinate 12 autonomous aisle robots picking orders, avoiding congestion, and recharging at battery docks", 0, 4, 1, 2, 3),
    ("Civic Grid: manage 32 municipal facilities, storm outage repairs, bus transit corridors, and busy downtown intersections at dawn", 4, 4, 2, 3, 3),
    ("ZekNova Grid: track 54 alien residents across five biomes with clan trade caravans, diplomatic links, and frontier supply lines", 2, 4, 2, 0, 0),
    ("Living District Cinema: 10 sunlit shops, diagonal avenues, 40 walking shoppers, 8 cyclists, 14 cars and 2 buses on Saturday afternoon", 4, 4, 2, 1, 2),
    ("AOE Evidence Review: interactive golden-hour boardroom data observatory with linked KPI pillars and glowing evidence trails", 0, 5, 3, 1, 3),
    ("Cyber Purple-Team Grid: defend a glowing digital vault against red-team lateral movement probes across a dark neon network topology", 2, 3, 3, 2, 3),
    ("Cinema Grid Campus Lab: wide tracking dolly shot across Meridian Hall courtyard with Celeste walking along sunlit brick paths", 1, 5, 2, 1, 2),
    ("Desert solar microgrid: balance battery storage, mirror towers, and cooling vents under harsh noon sun", 0, 2, 3, 4, 3),
    ("Volcanic forge foundry: molten steam convection rising from terraced smelters at twilight", 0, 2, 0, 0, 0),
    ("Misty harbor lighthouse: foghorn beacon sweeping across reef waves and bobbing fishing boats at dawn", 1, 3, 1, 3, 2),
    ("Floating greenhouse diorama: orbital glass dome hovering over a canyon with misty sprinklers and soft golden sunlight", 3, 1, 3, 1, 0),
]

# STRICTLY UNSEEN ZERO-SHOT TEST SET (25 prompts — NEVER used in training!)
UNSEEN_ZEROSHOT_TEST = [
    ("Isometric rooftop glasshouse cafe at twilight with warm hanging lanterns and wooden planters", 0, 5, 3, 0, 0),
    ("Isometric sky-island windmill foundry with rotating copper sails and rising forge smoke at sunset", 0, 2, 0, 1, 0),
    ("Isometric alien frontier trade citadel with four clan outposts and hover-convoy lanes at twilight", 0, 4, 2, 0, 3),
    ("Wide tracking shot of a midnight rain-soaked bullet train gliding across a neon viaduct", 1, 4, 1, 2, 1),
    ("Orbital overview of a ringed exoplanet mining station with orbiting cargo tugs in dark space", 2, 1, 0, 2, 3),
    ("Hero diorama of a brushed-aluminum espresso machine releasing gentle rising steam on a golden studio plinth", 3, 2, 3, 1, 0),
    ("Street-level cutaway of a busy misty dawn waterfront market with 30 pedestrians, bicycles, and delivery vans", 4, 4, 2, 3, 2),
    ("Bouncing crystal slime creature hopping across glowing neon stepping stones at night", 3, 0, 0, 2, 1),
    ("Rippling bioluminescent coral lattice swaying in a misty dawn underwater canyon", 1, 3, 3, 3, 2),
    ("Desert caravan convoy rolling past sunlit sandstone mesas with rising heat dust plumes", 0, 4, 1, 4, 1),
    ("Interactive isometric hospital logistics floor with autonomous medicine carts and corridor routing", 0, 4, 1, 3, 3),
    ("Golden-hour museum atrium diorama with cantilevered stairs and floating bronze mobiles", 3, 1, 3, 1, 0),
    ("Cybernetic defense dome repelling pulsing red lattice waves across a dark server matrix", 2, 3, 3, 2, 3),
    ("Wide tracking dolly following a lone fox trotting through snowy twilight pines", 1, 5, 0, 0, 2),
    ("Orbital solar-system orrery with glowing planets circling a golden sun", 2, 1, 3, 1, 0),
    ("Busy downtown transit hub cutaway with commuters, electric buses, and rush-hour crosswalks at golden hour", 4, 4, 2, 1, 2),
    ("Bouncing rigid-body marble run crashing down wooden desert ramps under bright noon sun", 0, 0, 0, 4, 3),
    ("Steam-powered volcanic observatory with rising ash convection plumes at twilight", 0, 2, 3, 0, 0),
    ("Neon cyberpunk street food alley cutaway with hover-scooters and walking crowds at night", 4, 4, 2, 2, 1),
    ("Hero product showcase of floating wireless headphones surrounded by rippling acoustic rings at dusk", 3, 3, 3, 0, 0),
    ("Wide tracking shot of a coastal rescue boat riding misty dawn ocean swells toward a beacon", 1, 3, 1, 3, 2),
    ("Isometric port container yard with gantry cranes and autonomous hauling trucks under desert noon sun", 0, 4, 1, 4, 3),
    ("Orbital overview of five alien island nations trading supplies across glowing sea lanes at twilight", 2, 4, 2, 0, 0),
    ("Hero diorama of a bouncing clockwork frog on a misty lily pad with soft morning fog", 3, 0, 0, 3, 0),
    ("Slow cinematic dolly through a sunlit botanical conservatory filled with terraced gardens", 1, 5, 3, 1, 2),
]


def set_seed(seed):
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


def featurize(text: str) -> np.ndarray:
    """Deterministic word + char-trigram hashed feature vector (zero external tokenizer)."""
    vec = np.zeros(HASH_DIM, dtype=np.float32)
    t = re.sub(r"[^a-z0-9\s-]", " ", text.lower())
    words = [w for w in t.split() if len(w) >= 2]
    for w in words:
        h = int(hashlib.md5(f"w:{w}".encode()).hexdigest(), 16) % HASH_DIM
        vec[h] += 1.5
        if len(w) >= 4:
            for i in range(len(w) - 3):
                g = w[i:i+4]
                hg = int(hashlib.md5(f"c:{g}".encode()).hexdigest(), 16) % HASH_DIM
                vec[hg] += 0.45
    norm = np.linalg.norm(vec)
    return vec / norm if norm > 0 else vec


def augment_training_set(seeds, rng):
    """Generates structural paraphrases ONLY from training seeds (never touches zero-shot test)."""
    prefixes = [
        "", "Build ", "Create ", "Stage ", "Visualize ", "Direct a Cinema Grid scene: ",
        "Generate an interactive world: ", "Put me in ",
    ]
    X, Y = [], []
    for text, c0, c1, c2, c3, c4 in seeds:
        for pref in prefixes:
            aug = pref + text
            v = featurize(aug)
            # Small feature dropout noise for robustness
            mask = (rng.random(HASH_DIM) > 0.08).astype(np.float32)
            X.append(v * mask)
            Y.append([c0, c1, c2, c3, c4])
    return np.stack(X), np.array(Y, dtype=np.int64)


class CinemaZeroShotDirector(nn.Module):
    """Multi-head Sentinel Grid -> Cinema Grid Engine zero-shot compiler."""
    def __init__(self, in_dim=HASH_DIM, hidden=192):
        super().__init__()
        self.backbone = nn.Sequential(
            nn.Linear(in_dim, hidden),
            nn.GELU(),
            nn.LayerNorm(hidden),
            nn.Dropout(0.25),
            nn.Linear(hidden, hidden),
            nn.GELU(),
            nn.LayerNorm(hidden),
            nn.Dropout(0.20),
        )
        self.h_cam = nn.Linear(hidden, len(CAMERA_CLASSES))
        self.h_mot = nn.Linear(hidden, len(MOTION_CLASSES))
        self.h_phy = nn.Linear(hidden, len(PHYSICS_CLASSES))
        self.h_lig = nn.Linear(hidden, len(LIGHT_CLASSES))
        self.h_ren = nn.Linear(hidden, len(RENDER_CLASSES))

    def forward(self, x):
        h = self.backbone(x)
        return self.h_cam(h), self.h_mot(h), self.h_phy(h), self.h_lig(h), self.h_ren(h)


def main():
    t0 = time.time()
    set_seed(SEED)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    dev_name = torch.cuda.get_device_name(0) if torch.cuda.is_available() else "cpu"

    # Strict disjointness proof (zero overlap between train & unseen zero-shot test)
    train_hashes = {hashlib.sha256(s[0].lower().encode()).hexdigest() for s in TRAIN_SEEDS}
    test_hashes = {hashlib.sha256(s[0].lower().encode()).hexdigest() for s in UNSEEN_ZEROSHOT_TEST}
    overlap = len(train_hashes & test_hashes)
    assert overlap == 0, f"Leakage detected: {overlap} overlapping prompts!"

    rng = np.random.default_rng(SEED)
    Xtr, Ytr = augment_training_set(TRAIN_SEEDS, rng)
    Xte = np.stack([featurize(s[0]) for s in UNSEEN_ZEROSHOT_TEST])
    Yte = np.array([[s[1], s[2], s[3], s[4], s[5]] for s in UNSEEN_ZEROSHOT_TEST], dtype=np.int64)

    Xtr_t = torch.tensor(Xtr, device=device)
    Ytr_t = torch.tensor(Ytr, device=device)
    Xte_t = torch.tensor(Xte, device=device)
    Yte_t = torch.tensor(Yte, device=device)

    model = CinemaZeroShotDirector().to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=3e-3, weight_decay=2e-2)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=120)

    for _ in range(120):
        model.train()
        perm = torch.randperm(len(Xtr_t), device=device)
        for s in range(0, len(Xtr_t), 64):
            b = perm[s:s+64]
            opt.zero_grad()
            outs = model(Xtr_t[b])
            loss = sum(F.cross_entropy(outs[k], Ytr_t[b, k]) for k in range(5))
            loss.backward()
            opt.step()
        sched.step()

    model.eval()
    with torch.no_grad():
        outs = model(Xte_t)
        preds = torch.stack([o.argmax(dim=-1) for o in outs], dim=1)
        head_names = ["camera_mode", "motion_brick", "physics_mode", "lighting_mood", "render_pipeline"]
        head_acc = {}
        for k, name in enumerate(head_names):
            head_acc[name] = round(float((preds[:, k] == Yte_t[:, k]).float().mean().item()) * 100, 2)
        mean_comp_acc = round(float(np.mean(list(head_acc.values()))), 2)
        exact_4plus = round(float(((preds == Yte_t).sum(dim=1) >= 4).float().mean().item()) * 100, 2)
        exact_5of5 = round(float(((preds == Yte_t).sum(dim=1) == 5).float().mean().item()) * 100, 2)

    # Random baseline expectation across 5 heads: avg(1/5, 1/6, 1/4, 1/5, 1/4) = 21.33%
    report = {
        "version": "sentinel-cinema-zeroshot-director-v1",
        "device": dev_name,
        "elapsed_sec": round(time.time() - t0, 2),
        "train_seed_prompts": len(TRAIN_SEEDS),
        "train_augmented_rows": len(Xtr),
        "unseen_zeroshot_test_prompts": len(UNSEEN_ZEROSHOT_TEST),
        "train_test_overlap": overlap,
        "random_baseline_mean_acc_pct": 21.33,
        "zeroshot_per_component_acc_pct": head_acc,
        "zeroshot_mean_component_acc_pct": mean_comp_acc,
        "zeroshot_4plus_of_5_components_pct": exact_4plus,
        "zeroshot_all_5_of_5_exact_pct": exact_5of5,
    }
    print("REPORT_JSON_BEGIN")
    print(json.dumps(report, indent=2))
    print("REPORT_JSON_END")


if __name__ == "__main__":
    main()
