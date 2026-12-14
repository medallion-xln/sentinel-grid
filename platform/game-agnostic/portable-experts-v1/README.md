# Portable collaborative review

[Runtime guide](bundle/README.md) · [Measured results](report.json) · [Offline trainer](train.mjs)

This directory targets the public relational request format from local-experts-v1. Keep Ollama and MFLUX on the workstation. Ship **one** generated file from bundle/, either sentinel.php or sentinel.mjs. Neither runtime needs the repo, a native extension or a separate model file.

## Offline build

Run from this directory with Node 22 and 64-bit PHP 8 or newer.

```sh
node train.mjs
node --test verify.test.mjs
(cd bundle && zip -X ../sentinel-portable-v1.zip README.md example.json sentinel.mjs sentinel.php)
```

Edit runtime.mjs and runtime.php as templates. The trainer uses the JavaScript feature extractor and writes both artifacts with identical learned parameters. Rebuild both together. Version the schema separately if changing feature semantics. Archive the previous builds and report, and keep evaluation data separate from further tuning. The revision suffix hashes the fitted trees. The report also records complete file digests.

## What was trained

One small action scorer serves four review functions. The trainer learns 24 depth-limited residual trees with integer outputs, a 20-row minimum leaf and a 0.22 learning rate. Training targets are signed square roots of synthetic action utility. HOLD is fixed to zero. Labels come from the existing deterministic 2L.12 consequence simulator. No Qwen, FLUX, private memory, existing mixture weights, live captures, Stage 3I material or oracle labels enter the portable runtime.

The experiment uses DISCOVERY variants 5000000 through 5003999. SHA-256 of family and profile assigns entire groups to a development evaluation split when the first 32 bits modulo five equal zero. Features include local properties, one-hop effects and activation estimates. They exclude IDs, family, profile and ground truth. The runtime approximates dependency chains and interactions. Unrelated game mechanics require new data and retraining.

## Reading the results

Metrics compare the unique highest-scoring proposal with the simulator's optimal set. Ties fall back to HOLD for these diagnostics. Normalized regret divides the utility lost relative to the best choice by the menu utility span, using zero for a constant menu. The baseline is always HOLD in this diagnostic. R0 retains the caller's supplied action in every case.

The 660 evaluation examples cover 17 groups absent from the 79 training groups. The proposal was optimal on 590 examples versus 424 for HOLD. It helped 223, harmed 46 and tied 391 by utility. These results are open synthetic diagnostics. Verification exercises both generated files with rolling history over all 4,000 examples and recalculates evaluation counts. No production certification or live deployment is implied.
