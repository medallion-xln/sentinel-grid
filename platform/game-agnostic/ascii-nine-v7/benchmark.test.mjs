import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {packet,create} from '../ascii-suite/v32/kernel.mjs';
import {runEpisode} from '../stage3h-ascii-competence-v1/harness.mjs';
import {candidate} from './controller.mjs';
import {cards} from './cards.mjs';
import {cards as prior} from '../ascii-nine-v6/cards.mjs';
import {summarize} from './report.mjs';
import {diagnose} from './diagnose.mjs';

const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const rows=read('episodes.jsonl').trim().split('\n').map(JSON.parse);
const games=rows.filter(r=>r.spec.game==='cards');
const losses=games.filter(r=>!r.v6.metrics.success);
function opening({spec:{game,seed,tier,family,sensor}}){
  return structuredClone(packet(create(game,seed,tier,{family,sensor})));
}

test('complete paired results with unchanged non-Cards paths and independent controls',()=>{
  const report=summarize(rows);
  assert.deepEqual(report,JSON.parse(read('results.json')));
  assert.equal(report.verifiedReplays,225);
  assert.equal(report.standard.episodes,72);
  assert.equal(report.stress.episodes,36);
  const {arms,versus}=report.games.cards;
  assert.equal(versus.v6.worse,0);
  assert.equal(arms.candidate.fallbacks,0);
  assert.ok(arms.candidate.successes>arms.v6.successes);
  assert.ok(arms.candidate.successes>arms.planner.successes);
  assert.equal(arms.planner.reviews,0);
  assert.ok(arms.candidate.overrides>0);
});

test('all seven loss audits reconstruct from offered actions and match hashes',()=>{
  const audits=JSON.parse(read('diagnostics.json'));
  assert.equal(audits.length,7);
  assert.equal(audits.length,losses.length);
  assert.equal(audits.filter(d=>d.v6.critical.length).length,5);
  for(const [i,audit] of audits.entries()){
    const row=losses[i];
    assert.ok(audit.v6.tooLate.tick<audit.v6.trace.length);
    for(const k of ['v6','candidate','planner']){
      const d=audit[k],actions=d.trace.map(turn=>turn.action);
      assert.deepEqual(d,diagnose(row.spec,{...row[k],actions,initialHash:row.initialHash}));
      assert.equal(d.score,row[k].metrics.teamScore);
      assert.equal(d.critical.length,row[k].metrics.criticalCardLosses);
    }
  }
});

test('plans use only visible identities and never depend on withheld conventions',()=>{
  for(const row of games){
    const p=opening(row),o=p.observation;
    for(const c of o.hands[o.viewer].cards) for(const f of ['rank','category'])
      Object.defineProperty(c,f,{get(){throw Error('concealed face accessed');}});
    Object.defineProperty(o,'partnerStyle',{get(){throw Error('withheld convention accessed');}});
    const options=cards(p,{});
    assert.ok(options.length>0 && options.every(x=>p.actions.includes(x.action)));
    if(o.clueMax<o.players) assert.deepEqual(options,prior(p,{}));
  }
});

test('a two-seat partner holding a single category gets the group clue',()=>{
  const p=opening(losses.find(r=>r.spec.tier===1));
  const options=cards(p,{}),value=x=>x.now+x.future-x.risk;
  const {action}=options.sort((a,b)=>value(b)-value(a))[0];
  assert.equal(action.type,'GIVE_CATEGORY_CLUE');
  assert.ok(p.observation.hands[action.parameters.target].cards.every(c=>c.category===action.parameters.category));
});

test('the extra play menu never spends the last error on a speculative opening',()=>{
  for(const r of games){
    const p=opening(r);
    p.observation.errors=1;
    assert.ok(!cards(p,{}).some(x=>x.action.type==='PLAY_CARD'));
  }
});

for(const {spec,candidate:expected} of losses.filter(r=>r.candidate.metrics.success)){
  test('recovered win repeats with world purity checks for '+spec.seed,()=>{
    const stats=Object.fromEntries(Object.keys(expected.stats).map(k=>[k,0]));
    const result=runEpisode({...spec,arm:'candidate'},{
      checkPurity:true,armFactory:(_,g,opts)=>candidate(g,opts,stats),
    });
    assert.ok(result.valid && result.replay && result.metrics.success);
    assert.equal(result.actionHash,expected.actionHash);
    assert.equal(result.finalStateHash,expected.finalStateHash);
    assert.deepEqual(stats,expected.stats);
  });
}
