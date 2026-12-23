// Development only. All four experts run after the public R0 mixture has decided.
import { createMixture, probabilities } from '@sentinel-grid/kernel/experimental-mixture';
import { deepFreeze, sha256 } from '../src/core/determinism.js';
import { EXPERTS, validatePublic } from '../src/mixture/relational.js';

function alexandria(history, decision) {
  const matches = history.filter(row => row.inputDigest === decision.inputDigest
    && row.sequence < decision.sequence);
  return {
    matches: matches.length,
    latest: matches.reduce((best, row) => !best || row.sequence > best.sequence ? row : best, null),
  };
}

function archimedes(runtime, request, decision) {
  const { legalActions: actions, omit = [] } = request;
  const scores = decision.trace.scores;
  if (!scores || !scores.every(Number.isFinite)) return { status: 'UNSCORABLE', rows: [] };
  const weights = probabilities(scores);
  const rows = actions.map(({ actionId }, i) => ({
    actionId, weight: weights[i], prime: actionId === decision.baselineActionId,
    proposed: actionId === decision.proposedActionId,
  }));
  const ranked = [...weights].sort((a, b) => b - a);
  return {
    status: decision.proposedActionId === decision.baselineActionId ? 'AGREE' : 'DISAGREE',
    ablations: EXPERTS.filter(name => !omit.includes(name)).map(name => {
      const probe = runtime.comparePublic({ ...request, omit: [...omit, name] });
      return { omitted: name, proposalChanged: probe.proposedActionId === null
        ? null : probe.proposedActionId !== decision.proposedActionId };
    }),
    topTie: ranked[0] === ranked[1],
    topGap: ranked.length > 1 ? ranked[0] - ranked[1] : null,
    rows,
  };
}

function forge(runtime, request, decision) {
  const replay = runtime.replay(request, decision);
  const reversed = runtime.comparePublic({ ...request, legalActions: request.legalActions.toReversed() });
  const scores = decision.trace.scores;
  return {
    replayExact: replay.pass,
    reversedProposalStable: scores && reversed.trace.scores
      ? reversed.proposedActionId === decision.proposedActionId : null,
    reversedScoresExact: scores && reversed.trace.scores
      ? sha256(scores) === sha256(reversed.trace.scores.toReversed()) : null,
    primeRetained: [decision, replay.actual, reversed].every(d =>
      !d.delegated && d.selectedActionId === request.primeActionId),
  };
}

// Only fixed labels, menu positions and numeric values enter the SVG.
function picasso({ status, rows }) {
  const height = 110 + rows.length * 34;
  const bars = rows.map(({ weight, prime, proposed }, i) => {
    const y = 84 + i * 34;
    return `<g transform="translate(20 ${y})"><text y="14">#${i + 1}</text>
<rect x="44" width="240" height="16" fill="#263950"/>
<rect x="44" width="${(240 * weight).toFixed(2)}" height="16" fill="#50ddbe"/>
<text x="296" y="14">${(100 * weight).toFixed(1)}%</text>
<text x="366" y="14">${prime ? 'Prime ' : ''}${proposed ? 'Proposal' : ''}</text></g>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="${height}" role="img">
<title>Picasso · Public mixture review · ${status}</title>
<rect width="100%" height="100%" fill="#101d30"/>
<g fill="#edf6ff" font-family="monospace" font-size="14">
<text x="20" y="30" font-size="18">Sentinel Grid · ${status}</text>
<text x="20" y="57">Menu order / rank weights · R0 · advisory only</text>
${bars.join('\n')}</g></svg>`;
}

export function createExpertReview(model) {
  const runtime = createMixture(model);
  const history = new Map();
  return Object.freeze({
    comparePublic(input) {
      const request = structuredClone(input);
      validatePublic(request.world, request.legalActions);
      const decision = runtime.comparePublic(request);
      const critique = archimedes(runtime, request, decision);
      const review = {
        alexandria: alexandria([...history.values()], decision),
        archimedes: critique,
        forge: forge(runtime, request, decision),
      };
      const result = deepFreeze({ decision, review, picassoSvg: picasso(critique) });
      const { recommendationHash, inputDigest, sequence, baselineActionId, proposedActionId } = decision;
      history.set(recommendationHash, { recommendationHash, inputDigest, sequence, baselineActionId, proposedActionId });
      if (history.size > 128) history.delete(history.keys().next().value);
      return result;
    },
  });
}
