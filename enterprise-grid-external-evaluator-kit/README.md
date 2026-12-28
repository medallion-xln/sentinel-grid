# Enterprise Grid — Business-Only External Evaluator Kit

**Scope:** Strictly **business decision-support** (`R0` advisory only — no live execution, no physical operations, no Civic Grid or warehouse robotics mixed in).  
**Base Commit:** `7c9bbc6dba8ddc83315ba24cd1e0217b1328870b` (`medallion-xln/sentinel-grid`, `main`)

## What Is Included
1. **Frozen Operations Policy (`Enterprise Grid v9.2`):**
   - `../enterprise-grid-v9-neural/enterprise_v9_2_weights.json` (`22.7 KB`, SHA-256 pinned in `MANIFEST.json`)
   - `reproduce_v9_2.mjs`: 1-command deterministic reproduction script verifying SHA-256 integrity, `0` hard-constraint violations, and exact 30-year blind holdout results against `Prime v8`, `Adaptive Conventional`, and `Fixed Conventional`.
2. **Pre-Registered Commercial Acceptance Criteria (`ACCEPTANCE_CRITERIA.md`):**
   - Fixed prior to any independent evaluation. Gates cannot be loosened after inspecting results.
3. **Blank Independent Evaluator Template (`INDEPENDENT_EVALUATOR_TEMPLATE.json`):**
   - Unfilled intake and scorecard template for an independent evaluator to author undisclosed business test cases and record external results.
4. **Enterprise Deal-Packet Auditor (`enterprise-grid-reviewer-v2:4b-q4_K_M`):**
   - Manifest slot reserved for v2 once it clears the pre-registered `0/35` false-pursuit blind gate.

## Quick Verification (Node 22 Required, Zero External Dependencies)
```bash
node enterprise-grid-external-evaluator-kit/reproduce_v9_2.mjs
```
This verifies:
- Frozen weights SHA-256 matches `MANIFEST.json`
- `enterprise-grid-v8/` baseline files are unmodified
- All `30` blind holdout years (`10,950` simulated days) run with **`0` hard-constraint violations**
- Exact annual profit deltas and paired 95% bootstrap CIs match the committed record.
