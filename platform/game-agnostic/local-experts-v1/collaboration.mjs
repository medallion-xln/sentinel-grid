import { sha256 } from '../src/core/determinism.js';

// Retrieve only earlier, distinct public inputs. Never pass stored prose or IDs to a model.
export function selectPriors(matches, current) {
  const seen = new Set([current.inputDigest]);
  const priors = [];
  for (const { id, summary, evidence, distance } of matches) {
    const d = evidence?.decision;
    if (!d || d.modelHash !== current.modelHash || d.domain !== current.domain ||
        d.version !== current.version || d.owner !== 'PRIME' || d.delegated !== false ||
        d.authority?.tier !== 'R0' || !Number.isSafeInteger(d.sequence) ||
        d.sequence < 0 || d.sequence >= current.sequence || seen.has(d.inputDigest) ||
        !Number.isFinite(distance) || !Array.isArray(d.trace?.scores) ||
        !d.trace.scores.length || d.proposedActionId == null) continue;
    const { recommendationHash, ...record } = d;
    if (sha256(record) !== recommendationHash || sha256({ summary, evidence }) !== id) continue;
    seen.add(d.inputDigest);
    const agreement = d.proposedActionId === d.baselineActionId;
    priors.push({ id, distance, agreement, choices: d.trace.scores.length,
      summary: 'Earlier proposal ' + (agreement ? 'agreed' : 'disagreed') +
        ' with Prime among ' + d.trace.scores.length + ' choices.' });
    if (priors.length === 3) break;
  }
  return priors;
}

export function contextFor(summary, prior, proof) {
  return [
    'Current review: ' + summary,
    'Z3 maximum score check: ' + (proof.maximum ? 'passed' : 'failed') + '.',
    prior.length ? 'Retrieved examples, ordered by similarity: ' + prior.map(p => p.summary).join(' ')
      : 'No eligible earlier examples.',
    'These are selected development examples with no outcome labels.',
  ].join('\n');
}

export function illustration(status, prior, focus, check) {
  const motif = {
    both: 'golden gears inside concentric clockwork rings',
    replay: 'a pair of matching engraved clockwork rings',
    agreement: 'two interlocking golden gears',
    disagreement: 'two separated golden gears',
  };
  return [
    'Intricate etched mechanical tree on dark indigo paper, luminous teal and gold branches, no lettering.',
    status === 'AGREE' ? 'Two paths join at the crown.' : 'Two paths split at the crown.',
    prior.length ? 'Beneath the roots, a row of small glass memory orbs: ' +
      prior.map(p => p.agreement ? 'teal' : 'amber').join(', ') + '.' : 'Bare roots.',
    focus === 'replay' ? 'Emphasize mirrored repeating patterns.' : 'Emphasize the central junction.',
    check ? 'At the trunk show ' + motif[check] + '.' : '',
  ].join(' ').trim();
}
