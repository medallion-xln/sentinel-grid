import { readFileSync } from 'node:fs';
import { comparePublic } from './combined.mjs';
const request = JSON.parse(readFileSync(new URL('example.json',import.meta.url)));
const { decision, advisory, portable } = comparePublic(request);
console.log({
  selected: decision.selectedActionId,
  existingProposal: decision.proposedActionId,
  portableProposal: portable.archimedes.proposedActionId,
  combinedProposal: advisory.proposedActionId,
  reason: advisory.reason,
  delegated: decision.delegated,
});
