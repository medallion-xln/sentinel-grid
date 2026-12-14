# Nine-expert collaboration plan

**Goal** — Recover missed multi-turn opportunities while preserving v2's gains, Prime's R0 authority and the portable runtime. Start with the planning rule. Keep the existing trained weights fixed for the first comparison.

## Evidence and priority

The [v2 report](nine-experts-v2/result.json) records 374/384 optimal outcomes on the original set and 371/384 on the fresh set. The advice beat Prime 34 times and tied 734 times. These are offline simulations. Both sets have now been examined and will serve as regression tests.

I replayed all 23 misses against [the exhaustive evaluator](end-to-end-v1/metrics.mjs). The table groups each episode by the first action after which no optimal completion remained. Loss is the full episode's shortfall from the optimum in utility units. Each episode counts once.

| Priority | Decision at first irreversible loss | Episodes | Lost utility | Example variants |
|---|---|---:|---:|---|
| 1 | No funded plan, inhibitor present | 17 | 10.434921 | 9000062, 12000039 |
| 2 | Positive immediate return chosen | 3 | 1.705947 | 12000019, 12000073, 12000676 |
| 3 | No funded plan, no inhibitor | 2 | 0.377915 | 9000076, 12000328 |
| 4 | Incomplete sampling, Prime fallback | 1 | 0.047446 | 9000595 |

[The planner](nine-experts-v2/plans.mjs) skips the entire world when it sees any inhibitor. Of the 18 misses with inhibitors, 17 first lost the optimum under the no-plan rule. The remaining case took a positive return. The replay identifies where to investigate. It does not prove that relaxing the rule will recover every loss.

## Work in order

### 1. Preserve the reference and make failures reproducible

- Start a separate `nine-experts-v3/` directory. Keep the [baseline](end-to-end-v1/README.md), [v1](nine-experts-v1/README.md) and [v2](nine-experts-v2/README.md) unchanged.
- Automate the replay above. Record each turn's legal menu, sampled returns, expert preferences, rejected plans, remaining turns and best attainable continuation. Keep optimal returns, variant IDs and outcome labels in the evaluator only.
- Separate planner skip reasons from genuine absence of a profitable plan. Add explicit regression cases for all 23 misses and the seven earlier losses. Track all 768 worlds to catch new regressions.
- **Exit check** — Reproduce the four counts and total shortfall of 12.566229, all seven prior recoveries and identical Prime selections.

### 2. Test local handling of inhibitors first

- Use Nexus's public relationship graph to trace dependencies, substitutes, support and inhibition around the proposed repairs. Include downstream effects on existing suppliers and other objectives.
- Let Horizon consider a plan when an inhibitor is provably unrelated. For connected inhibitors, bound capacity after each action, include displaced utility and intervention costs, and reject any plan whose feasibility or positive net benefit cannot be established. Preserve the fallback for unresolved cycles.
- Have Forge check legality, action reuse, ordering and budget. Carry the remaining plan through Alexandria, then check it against the next public observation. Include cases where an apparently profitable action disables an existing supplier.
- **Exit check** — Compare this change alone with v2 on development worlds. Require positive net improvement, no newly negative episodes versus HOLD and a case-by-case explanation of any regression. Record how many of the 17 cases actually improve.

### 3. Address the other six misses separately

- **Three immediate gains** — Compare Vanguard's short-term preference against Horizon's conservative multi-turn margin. Test an exception only when a feasible alternative can outperform taking the immediate gain and continuing. Retain the final-turn return rule.
- **Two unrecognized plans** — Trace capacity support, substitution, shared actions and cost assumptions. Change only the constraint shown to reject a feasible plan.
- **One incomplete search** — Audit visit coverage within the fixed 24 simulations. Retain Prime's fallback for unobserved actions. Keep any change to Prime's search algorithm in a separate experiment.
- **Exit check** — Evaluate each change in isolation and together. Keep a simpler version if additional logic adds no measurable benefit. Defer retraining until errors remain attributable to the learned rankings.

### 4. Establish whether the improvement generalizes

- Use separate development worlds for iteration. Before seeing new results, freeze the code, weights, metrics and selection rule. Reserve at least 384 unseen worlds, four in each of the 96 groups. Check initial-state hashes for overlap with previous training, development and evaluation sets.
- Replay Prime, v2, each proposed change, the full candidate, the governed route and the rebuilt portable module. Keep three turns, 24 simulations per decision, fresh histories and identical seeds. Enumerate all 136 terminal paths per world only after decisions finish.
- Report paired wins, ties and losses against Prime and v2, mean utility, normalized regret, optimal rate, below-HOLD count, per-group regressions, p50/p95 latency and bundle size. Use the baseline's 10,000 grouped bootstrap resamples. Report the 768 known worlds separately from new evidence.
- **Proposed acceptance criteria** — Preserve all seven earlier recoveries and all 34 v2 wins over Prime. No new utility losses against Prime on the known sets. Require a positive mean improvement over v2 on unseen worlds with the lower 95% confidence bound above zero. If inconclusive, retain v2 and report the uncertainty.
- **Runtime checks** — Require exact Prime ownership, legal actions, source/bundle replay parity, unchanged simulation counts and no external model services. Investigate p95 overhead above 10% versus v2 on the same host before advancing.

### 5. Prepare a deployment decision

Package the winning module with its license, weights hash, benchmark evidence and rollback instructions. If approved for a later server trial, run advice in read-only shadow mode first. Measure decision disagreements, missed deadlines, fallback frequency and memory isolation. Keep Prime as the sole action owner. A live authority change requires a separate decision.

**First deliverable** — A reproducible 23-case diagnostic report and an inhibitor-only comparison against v2. Use that result to decide whether to proceed with the other ranking changes.
