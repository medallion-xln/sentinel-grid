import { selectPriors, contextFor, illustration } from './collaboration.mjs';
import { createExpertReview } from '../expert-review-v1/index.mjs';
import { openMemory } from './memory.mjs';
import { assess, proposeRegression, render, verifyMaximum } from './models.mjs';

// Only a public development review enters this lane. No generated content goes to Prime.
export function createLocalReview(model, { directory } = {}) {
  const session = createExpertReview(model);
  const memory = openMemory({ directory });
  return {
    close: memory.close,
    find: memory.find,
    reindex: memory.reindex,
    async comparePublic(request, { includeForge = false, includePicasso = false } = {}) {
      const original = session.comparePublic(request);
      const { decision, review } = original;
      const { status, rows, topGap, topTie, ablations } = review.archimedes;
      if (status === 'UNSCORABLE') throw Error('No scores for local review');
      const index = rows.findIndex(r => r.proposed);
      const changed = ablations.filter(a => a.proposalChanged).map(a => a.omitted);
      const summary = [
        'On one synthetic example the proposal', status === 'AGREE' ? 'agreed' : 'disagreed',
        'with Prime among', rows.length, 'legal choices.',
        topTie ? 'The top rank was tied.' : 'The top rank was unique.',
        topGap === null ? '' : 'The two highest rank weights differed by ' + topGap.toFixed(4) + '.',
        changed.length ? 'Omitting these inputs changed the proposal: ' + changed.join(', ') + '.'
          : 'No tested omission changed the proposal.',
        review.forge.replayExact ? 'Replay was exact.' : 'Replay differed.',
        'Game outcomes were not measured.',
      ].join(' ');
      const prior = selectPriors(await memory.find(summary, 50), decision);
      const id = await memory.remember(summary, { decision, review });
      const proof = await verifyMaximum(decision.trace.scores, index);
      const context = contextFor(summary, prior, proof);
      const critique = await assess(context, status === 'AGREE', prior);
      const local = {
        alexandria: { id, prior },
        archimedes: { proof, critique, evidenceIds: [id, ...prior.map(p => p.id)] },
      };
      if (includeForge) {
        local.forge = await proposeRegression(context, critique.focus, status === 'AGREE');
        local.forge.requestedFocus = critique.focus;
      }
      if (includePicasso) {
        const prompt = illustration(status, prior, critique.focus, local.forge?.check);
        local.picasso = { ...await render(prompt), prompt };
      }
      return { ...original, local };
    },
  };
}
