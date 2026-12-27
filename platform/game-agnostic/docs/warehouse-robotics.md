# Warehouse robotics and resource allocation

The registered `warehouse-robotics:warehouse-robotics-adapter` recommends a complete wave or holds at R0. Sentinel Prime evaluates the proposal against holding. The planner computes the routes before Prime runs. The CLI verifies replay and binds the proposed schedule to a hash of its input and result.

## Run locally

From `platform/game-agnostic` with Node 22.12 or newer, run

```sh
npm run --silent warehouse:recommend -- ups
npm run --silent warehouse:recommend -- snapshots/warehouse-robotics/usps.json
npm run --silent warehouse:benchmark
node --test tests/warehouse-robotics.test.js
```

The four presets are synthetic design examples. Their values and facility layouts are invented. Public descriptions informed the use cases.

- [UPS ORION](https://www.globenewswire.com/news-release/2020/01/29/1977072/0/en/UPS-ToEnhance-Orion-With-Continuous-Delivery-Route-Optimization.html) motivates replanning as commitments and travel times change. This implementation handles indoor pickup and dock sequences.
- [Amazon Proteus](https://www.aboutamazon.com/stories/amazon-robotics-autonomous-robot-proteus-warehouse-packages) motivates outbound cart movement.
- [USPS package sorting](https://news.usps.com/2026/12/23/usps-delivers-during-the-holiday-home-stretch/) motivates a constrained induction station.
- [FedEx air hub robotics](https://newsroom.fedex.com/newsroom/europe-english/fedex-improves-operational-processes-at-its-air-network-location-in-cologne-with-ai-powered-sorting-robot) motivates parcel induction with a modeled departure cutoff.

## Replan

Feed one complete JSON envelope per line to `node scripts/recommend-warehouse.mjs --stream`. Each line yields one JSON result. Invalid input stops the process. To try closing a lane, run

```sh
node --input-type=module -e '
import {readFileSync} from "node:fs";
const wave=JSON.parse(readFileSync("snapshots/warehouse-robotics/ups.json"));
console.log(JSON.stringify(wave));
wave.snapshotId="dock-delay";
wave.payload.lanes=wave.payload.lanes.filter(l=>l.origin!=="east"||l.destination!=="dock");
console.log(JSON.stringify(wave));
' | node scripts/recommend-warehouse.mjs --stream
```

Use a fresh snapshot ID and a common time origin per wave. The caller owns ordering and freshness. Remove finished and committed jobs. Project each busy robot to its next free node, ready minute and remaining range. Reserve committed station time with its ready minute. Remove unavailable robots and closed lanes, update traffic times and add new jobs. A new proposal supersedes all uncommitted assignments. There is no live feed or dispatch.

## Model

See the [input schema](../production-adapters/warehouse-robotics/sentinel-grid.snapshot.schema.json) and [example](../snapshots/warehouse-robotics/ups.json). A wave supports 64 nodes, 512 directed lanes, 12 robots, 24 stations and 48 jobs. Use integer minutes. A robot drives empty to pickup, waits until release if early, carries one load to a fixed station and stays through service. It needs the specified skill, payload capacity, remaining driving minutes and shift time. Each station serves one job at a time. Deadline and shift end include service. Parallel lanes use minimum travel time. Shortest paths assume constant lane times within a snapshot.

Score equals the sum of completed job values minus total travel minutes, counting empty and loaded travel. One minute costs one point. Deferral earns zero. Set values to reflect priorities. An optimum can defer feasible work. Waiting and service consume time but incur no direct cost. The baseline visits jobs by deadline and chooses the earliest feasible finish with positive incremental score.

## Search and verification

The generalized problem includes directed Hamiltonian path. Give one robot a start node with a unit edge to every vertex, one co-located pickup and station per vertex, unit service, unit edge times, range n and deadline 2n. With value n+1 per job, completing all n jobs within range reaches score n² exactly when the original graph has a Hamiltonian path. Any omitted job leaves at most (n−1)(n+1) points. This motivates bounding search. It leaves P versus NP open.

The planner tries deadline and value orders and up to two passes of single-job relocation. For up to eight jobs it also enumerates feasible next job and robot pairs with branch-and-bound, capped at 20,000 visited states. Each prefix permits stopping. Any feasible schedule orders its activities on each robot and station. Ordering by service start respects both orders, and scheduling each as early as possible cannot delay any successor.

Ignoring empty travel and contention bounds remaining utility by the sum of positive job values net of loaded travel for jobs feasible alone. A job infeasible alone remains infeasible after other work because range and availability only tighten and shortest paths obey the triangle inequality. Exhaustion proves optimality. Otherwise the root bound remains valid. The gap is an upper limit on possible improvement in points. Zero means proven optimal under these assumptions. The 32-job benchmark uses relocation only.

The tests independently enumerate the four small fixtures and audit path costs, time windows, station conflicts, range, skills and loads. No lane occupancy, human proximity, collision avoidance, charging, detailed battery physics, street navigation or emergency controls are modeled. Keep motion control and safety interlocks in the facility's validated control system.
