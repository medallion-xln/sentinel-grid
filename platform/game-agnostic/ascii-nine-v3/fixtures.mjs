import evidence from '../stage3h-ascii-competence-v1/evidence/dev-run.json' with {type:'json'};
import { DEV_SEEDS, DEV_FAMILY } from '../stage3h-ascii-competence-v1/population.mjs';
import { GAMES } from '../stage3h-ascii-competence-v1/games.mjs';

export const fixtures = evidence.rows.map(({spec,stratum,results,initialHash})=>{
  if(!DEV_SEEDS.includes(spec.seed) || !GAMES.includes(spec.game) ||
     ![DEV_FAMILY,DEV_FAMILY+'_MIRRORED'].includes(spec.family)) throw Error('Unexpected population');
  return {spec,stratum,baseline:{...results.STRONGEST_NATIVE,initialHash}};
});
