import { readFileSync } from 'node:fs';
import { createLocalReview } from './index.mjs';
import { buildStage2L12World } from '../src/lab/stage2l12-nexus-semantic-grounding-and-observable-utility.js';
import { render, propose, checkOllama, registry } from './models.mjs';

const [command = 'review', ...args] = process.argv.slice(2);
if (command === 'models') {
  for (const role of ['alexandria', 'archimedes', 'archimedesFallback', 'forge']) {
    console.log(role, await checkOllama(role), registry[role].digest);
  }
} else if (command === 'render') {
  console.log(await render(args.join(' ')));
} else if (command === 'forge') {
  console.log((await propose(args.join(' '))).text);
} else {
  const model = JSON.parse(readFileSync(new URL('../artifacts/mixture-v1/model.json', import.meta.url)));
  const session = createLocalReview(model);
  try {
    if (command === 'find') console.log(await session.find(args.join(' ')));
    else if (command === 'reindex') console.log('Indexed:', await session.reindex());
    else if (command === 'review' || command === 'collaborate') {
      const all = command === 'collaborate';
      if (all) {
        const earlier = buildStage2L12World('DISCOVERY', 2);
        await session.comparePublic({
          world: { entities: earlier.world.entities, relations: earlier.world.relations },
          legalActions: earlier.legalActions, primeActionId: earlier.legalActions[0].actionId,
          sequence: 0, observationId: 'local-demo-prior',
        });
      }
      const { world: { entities, relations }, legalActions } = buildStage2L12World('DISCOVERY', 1);
      const request = { world: { entities, relations }, legalActions, observationId: 'local-demo',
        sequence: 1, primeActionId: legalActions[0].actionId };
      const result = await session.comparePublic(request, {
        includeForge: all || args.includes('--forge'), includePicasso: all || args.includes('--picasso'),
      });
      console.log(JSON.stringify({ local: result.local, delegated: result.decision.delegated }, null, 2));
    } else throw Error('Expected models, collaborate, review, render, forge, find or reindex');
  } finally { session.close(); }
}
