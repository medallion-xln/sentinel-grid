// Offline only. Project out generator metadata and preserve opaque relational joins.
import { createHash } from 'node:crypto';
import { sha256 } from '../src/core/determinism.js';
import { buildStage2L12World, deriveGroundTruth } from '../src/lab/stage2l12-nexus-semantic-grounding-and-observable-utility.js';
import { choice } from '../src/mixture/experimental.js';
import protocol from './protocol.json' with { type: 'json' };
import previous from '../artifacts/mixture-v1/report.json' with { type: 'json' };

export function* corpus(split) {
  if (!['fit','test'].includes(split)) throw Error('Unknown partition');
  const seen = new Set();
  for (let variant = protocol[split+'Start']; seen.size < protocol[split+'Count']; variant++) {
    const c = buildStage2L12World('DISCOVERY', variant);
    const group = c.family + '|' + c.profile;
    const portableTrain = createHash('sha256').update(group).digest().readUInt32BE() % 5 !== 0;
    const commonTrain = previous.groups.TRAIN.includes(group) && portableTrain;
    if (commonTrain !== (split === 'fit')) continue;
    const novel = previous.groups.FINAL.includes(group) && !portableTrain;
    const names = new Map(c.world.entities.map((e,i) => [e.entityId, 'e'+i]));
    const world = {
      entities: c.world.entities.map(e => ({...e,entityId:names.get(e.entityId)})),
      relations: c.world.relations.map((r,i) => ({...r,relationId:'r'+i,from:names.get(r.from),
        to:names.get(r.to), replaces:r.replaces == null ? null : names.get(r.replaces)})),
    };
    const legalActions = c.legalActions.map((a,i) => ({...a,actionId:'a'+i,
      targetEntityId: a.targetEntityId === null ? null : names.get(a.targetEntityId)}));
    const observationId = sha256({world,legalActions});
    if (seen.has(observationId)) throw Error('Duplicate fixture');
    const sequence = seen.size;
    seen.add(observationId);
    const entities = new Map(world.entities.map(e => [e.entityId,e]));
    const local = legalActions.map(a => {
      const e = entities.get(a.targetEntityId);
      return e ? e.objectiveValue - e.restorationCost * 1e-6 : 0;
    });
    const primeActionId = choice(local,legalActions,null);
    yield { group, novel, variant, request: { world,legalActions,observationId,sequence,primeActionId } };
  }
}

export function labels({world,legalActions}) {
  const truth = deriveGroundTruth(world, legalActions);
  return Object.fromEntries(truth.scored.map(a => [a.actionId, a.actionUtility]));
}
