# Local pretrained experts

Opt-in Node 22 development wrapper around [expert review](../expert-review-v1/README.md). Run commands from `platform/game-agnostic/local-experts-v1` with the local Ollama server running. Use synthetic development records only. The wrapper has no access to Stage 3I keys and no live execution path. Callers must keep sealed data and private source out of development prompts.

## Try the installed runtime

```sh
node demo.mjs models
node demo.mjs collaborate
node demo.mjs review --forge --picasso
node demo.mjs find 'Where did the ranking disagree with Prime?'
node demo.mjs forge 'Propose a Node test for sorting tied scores'
node demo.mjs render 'An isometric library of luminous blue glass'
```

The review fixture supplies the first legal action as a synthetic baseline. The standalone commands print suggestions or an image path. Model calls queue within a process and request Ollama eviction after inference. Run a single process at a time on a 16 GB Mac.

```js
import { createLocalReview } from './index.mjs';
const session = createLocalReview(model);
try {
  const { decision, local } = await session.comparePublic(publicRequest, {
    includeForge: true, includePicasso: true,
  });
  console.log(decision.recommendationHash, local);
} finally {
  session.close();
}
```

- Alexandria persists the public decision and deterministic review in `~/.sentinel-grid/alexandria.sqlite`. sqlite-vec compares Qwen3 embeddings of the summaries by cosine distance. Earlier decisions supply comparison evidence for Archimedes. Configure a separate directory per project. Database writes can outlive an incomplete review. Data stays on disk until removed.
- Archimedes asks Qwen3 4B to prioritize a regression check. A truncated reasoning pass is discarded and retried once with Qwen3 Instruct. Read the model digest and thinking flag on the returned critique. Z3 separately checks whether the proposed score is maximal, including ties. It does not verify the prose or establish game utility.
- Forge uses Qwen2.5-Coder 7B. In a review it selects a regression assertion for a fixed Node test template. The standalone forge command produces free-form code. Review its text manually. No generated code is evaluated, written to source files or promoted.
- Picasso uses the [MLX community checkpoint](https://huggingface.co/mlx-community/flux2-klein-4b-4bit) of FLUX.2 Klein 4B with MFLUX. Its illustration reflects agreement or disagreement. Images go under `~/.sentinel-grid/renders` and never enter the decision or memory record.

Generation is unverified and may vary. Review results do not qualify the models for delegation.

## Collaboration

Run `node demo.mjs collaborate` to review two distinct synthetic fixtures and produce a local illustration. The first record makes history available even on a fresh database. The second uses all four experts. For programmatic use, pass increasing sequence numbers and keep unrelated runs in separate directories.

1. Alexandria filters the nearest 50 matches to at most three earlier, distinct inputs with matching model, version and domain. It checks record digests and projects only agreement and choice counts into the prompt. A hash checks integrity, not source authenticity.
2. Archimedes receives the current review, Z3 result and those projected facts. The model chooses comparison or replay. The runtime computes agreement counts and builds the critique from measured facts and the chosen focus. The evidence IDs identify the supplied records. No prior prose or generated answer becomes a source of truth.
3. Forge receives the evidence context and suggested focus. The test always includes the requested check. Forge can add the other check as well. The resulting test snippet assumes test, assert, comparePublic and request are in scope.
4. Picasso receives a prompt built from fixed phrases. Teal and amber orbs represent prior agreements and disagreements. Gears represent comparison and clockwork rings represent replay. Inspect the returned prompt for the intended encoding. The illustration may omit details.

An empty history still permits review. The nearest records are examples, not outcome measurements. No generated text, image or retrieved history is sent to Prime.

## Reproduce on Apple Silicon

Use Node 22.15 or newer within 22.x, Python 3.12, uv, curl and Ollama. Node 22 marks node:sqlite experimental.

```sh
npm ci --ignore-scripts
uv venv --python 3.12 .venv
uv pip install -r requirements.txt
ollama pull qwen3-embedding:0.6b
ollama pull qwen3:4b
ollama pull qwen3:4b-instruct-2507-q4_K_M
ollama pull qwen2.5-coder:7b
node demo.mjs models
.venv/bin/python picasso.py install
node --test *.test.mjs ../expert-review-v1/review.test.mjs ../tests/mixture-adoption.test.js
node smoke.mjs --picasso
```

The installer resumes partial files and checks the pinned snapshot. The smoke test uses temporary memory, leaves a PNG when requested and compares the unchanged decision with the public mixture. It checks integration, not the truth of generated commentary or usefulness of code.

## Upgrade and roll back

Keep the previous Ollama tag available under an immutable local alias before pulling a replacement. Record the model name and full manifest digest in registry.json. The runtime rejects missing and changed Ollama models. For a new embedding digest run `node demo.mjs reindex` before querying. Indexes are separate by digest, so the old model can reuse its own vectors. For Picasso change the repo, revision and corresponding file list and hashes in picasso.lock.json together with registry.json, then run the installer. Confirm loader compatibility if changing architecture. Preserve the previous registry, snapshot and dependency locks until the candidate passes regression tests and task-specific evaluation. Restore them to roll back.
