# End-to-end baseline v1

[Measured results](RESULTS.md) · [Protocol](protocol.json) · [Frozen baseline](baseline.json) · [Per-episode records](episodes.jsonl)

Run from `platform/game-agnostic/end-to-end-v1` on Node 22.

```sh
node --test baseline.test.mjs
node run.mjs --verify
node run.mjs --compare
```

Verification reruns every episode and checks input hashes, results and trace identities. Wall-clock timings can vary. Comparison is the default and prints changes from the saved reference without overwriting it. It requires the same protocol, initial states and attainable scores. For future candidates, rebuild the matching JS bundle first. A divergence between the source and bundled runtime or a change to Prime's ownership fails the run. The original recording used `node run.mjs --record`, which refuses to overwrite existing evidence. Create a separate versioned directory to change the experiment.

## What the baseline measures

This offline benchmark exercises the integrated relational SDK route, from real Prime root PUCT through recommendation, advisory processing, a detached transition and final episode accounting. It compares the current governed system with Prime alone and records the cost of adding the experts. The prior single-decision benchmark used a local-value proxy. None of its accuracy numbers are directly comparable with these results.

1. Generate public 2L.12 DISCOVERY worlds from variant 9,000,000. Take the first four in each of 96 topology/profile combinations. Mask the generator's identifiers. Keep the generator labels and outcome reference outside the controller. These are new instances of familiar synthetic problems.
2. Start each arm from a fresh copy with empty history. Use three turns, five one-use interventions and a reusable HOLD. The order changes the state and can change the value of subsequent interventions. Each turn supplies a public observation and current legal menu. Prime may query the deterministic simulator for 24 single-step transitions, with a common seed for corresponding turns. The search does not receive the exhaustive return table.
3. On the integrated route, execute the existing relational mixture, the portable review, and the learned selector. Check Prime ownership, legal menu binding, R0 authority, score order, conditional replay, SVG generation, and memory carried through JSON. Only the detached harness advances the simulated episode. The selected action always belongs to Prime.
4. Run separate hypothetical episodes following each source of advice. They use their own evolving states, menu, Prime search and history. A portable tie reverts to Prime. These are simulated alternatives for analysis only. The extra arms share the full computation to isolate the effect of changing which proposal the harness follows.
5. After every arm is complete, enumerate all 136 legal three-turn sequences per initial state. Score the change in objective utility from initial to terminal world minus intervention costs. Check that each arm's accumulated step rewards match the independently accounted terminal return. Optimality counts all ties. Normalized regret divides the gap to the best attainable total by the best-to-worst span with zero for a constant span. HOLD earns zero net utility. Mean net utility is reported in units of one million simulator micro-units.
6. Replay the entire governed trajectory using the standalone JS module under Node. Compare hashes of Prime packets, original mixture decisions, portable outputs and selector results alongside every state, action and reward. Stable episode records exclude timing. Paired net-utility intervals use 10,000 bootstrap samples of whole topology/profile groups of equal size.

## Scope and overhead

Prime alone and the integrated source run use the same Node SDK. Timers exclude corpus construction, exhaustive reference enumeration and cross-arm comparisons. Decision time covers recommendation plus checks, memory serialization and action lookup. Step time adds the simulated transition and evidence hashing. Episode time adds initialization and final outcome accounting. Arm order rotates, with a separate warm-up per arm. Bundle timing under Node includes the standalone hashing implementation. No time budget is enforced.

The relational path includes the local value, risk, cost and both Nexus scorers plus Alexandria, Archimedes, Forge and Picasso in their portable roles. Oracle abstains on these inputs. Horizon and Vanguard have no compatible active binding in this path. There is no attempt to imitate their output. The native Forge World instrumentation campaign is an independent offline check of the observation-to-experience pipeline, including calibration, trace routing, ledger and outcome handling. Its eight fault and control fixtures carry no weight in the relational scores.

## Workstation probe

`node workstation.mjs` requires the previously installed local models and services. It runs a single three-turn episode, reopens temporary SQLite memory each turn, runs embedding retrieval, reasoning, Z3, coding and image generation alongside the standalone recommendation and checks the final database. PNGs remain in the local rendering directory. Generated content never influences game choices. [Recorded workstation timings](workstation.json) are a functional sample, not a latency distribution or a release requirement. No networked game, live server, sealed Stage 3I sample, training or promotion is involved.
