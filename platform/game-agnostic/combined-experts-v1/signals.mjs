import { probabilities } from '../src/mixture/experimental.js';

// Compare two legal proposals in their own units. Neither branch sees outcome labels.
export function signals(actions, existing, portable) {
  const i = actions.findIndex(a => a.actionId === existing.proposedActionId);
  const j = actions.findIndex(a => a.actionId === portable.archimedes.proposedActionId);
  if (i < 0 || j < 0 || i === j) return null;
  const scores = existing.trace.scores;
  const weights = probabilities(scores);
  const tree = portable.archimedes.scores;
  const row = {
    existingGap: Math.log1p(scores[i] - scores[j]),
    weightGap: weights[i] - weights[j],
    portableGap: Math.log1p(tree[j] - tree[i]),
    portableBest: tree[j],
    portableOther: tree[i],
  };
  for (const kind of ['HOLD','RESTORE','REINFORCE','PROTECT','BYPASS']) {
    row['existing_' + kind] = Number(actions[i].kind === kind);
    row['portable_' + kind] = Number(actions[j].kind === kind);
  }
  return row;
}
