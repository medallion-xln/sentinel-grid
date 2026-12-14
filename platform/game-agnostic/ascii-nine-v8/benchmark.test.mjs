import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {create,packet} from '../ascii-suite/v32/kernel.mjs';
import {runEpisode} from '../stage3h-ascii-competence-v1/harness.mjs';
import {candidate} from './controller.mjs';
import {cards,shortlist,tempo} from './cards.mjs';
import {cards as prior} from '../ascii-nine-v7/cards.mjs';
import {summarize} from './report.mjs';
import {diagnose} from './diagnose.mjs';

const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const rows=read('episodes.jsonl').trim().split('\n').map(JSON.parse);
const games=rows.filter(r=>r.spec.game==='cards');
const losses=games.filter(r=>!r.v7.metrics.success);
function opening({spec:{game,seed,tier,family,sensor}}){
  return structuredClone(packet(create(game,seed,tier,{family,sensor})));
}

test('all runs match the report, including the untouched games and planner controls',()=>{
  const report=summarize(rows);
  assert.deepEqual(report,JSON.parse(read('results.json')));
  assert.equal(report.verifiedReplays,225);
  assert.equal(report.standard.episodes,72);
  assert.equal(report.stress.episodes,36);
  const {arms,versus}=report.games.cards;
  assert.equal(versus.v7.worse,0);
  assert.equal(versus.v7.lost,0);
  assert.equal(arms.candidate.fallbacks,0);
  assert.ok(arms.candidate.successes>arms.v7.successes);
  assert.ok(arms.candidate.successes>arms.planner.successes);
  assert.equal(arms.planner.reviews,0);
  assert.ok(arms.candidate.overrides>0);
});

test('all five loss audits reconstruct from offered actions across deal transitions',()=>{
  const audits=JSON.parse(read('diagnostics.json'));
  assert.equal(audits.length,5);
  assert.equal(audits.length,losses.length);
  for(const [i,audit] of audits.entries()){
    const row=losses[i];
    const opening=audit.v7.rounds[0];
    assert.ok(opening.tooLate.tick<opening.trace.at(-1).tick);
    for(const k of ['v7','candidate','planner']){
      const d=audit[k],actions=d.rounds.flatMap(deal=>deal.trace.map(turn=>turn.action));
      assert.deepEqual(d,diagnose(row.spec,{...row[k],actions,initialHash:row.initialHash}));
      assert.deepEqual(d.rounds.map(({score,success,round,errorsUsed})=>({score,success,round,errorsUsed})),row[k].rounds);
      assert.equal(d.rounds.at(-1).critical.length,row[k].metrics.criticalCardLosses);
      for(const deal of d.rounds.slice(0,-1)){
        assert.ok(deal.success);
        assert.equal(deal.tooLate,null);
        assert.equal(deal.trace.at(-1).score,d.target);
      }
    }
  }
});

test('countdown capacity replaces the draw budget and no longer includes a full rotation',()=>{
  const o={players:3,score:12,target:16,discard:[],deckRemaining:1,finalTurns:null};
  assert.equal(tempo(o).slack,0);
  assert.equal(tempo({...o,deckRemaining:0,finalTurns:2}).slack,-2);
});

test('a must-score turn removes clues, discards and impossible plays',()=>{
  const p=opening(games[0]),o=p.observation;
  o.finalTurns=2;
  o.target=o.score+2;
  o.hands[o.viewer].knowledge[0].ranks=[2];
  const options=cards(p,{});
  assert.ok(options.length>0);
  assert.ok(options.every(x=>x.action.type==='PLAY_CARD' && x.action.parameters.slot!==0));
  o.errors=1;
  assert.deepEqual(cards(p,{}),prior(p,{}));
});

test('symmetric play options share a review slot only during the countdown',()=>{
  const p=opening(games[0]),o=p.observation;
  const plays=p.actions.filter(a=>a.type==='PLAY_CARD').map(action=>({action}));
  assert.equal(shortlist(o,plays).length,plays.length);
  o.finalTurns=2;
  assert.equal(shortlist(o,plays).length,1);
  o.hands[o.viewer].knowledge[1].evidence.push({positive:true});
  assert.equal(shortlist(o,plays).length,2);
});

for(const {spec,candidate:expected} of losses){
  test('repeat with concealed faces and world purity checks, tier '+spec.tier+' seed '+spec.seed,()=>{
    const stats=Object.fromEntries(Object.keys(expected.stats).map(k=>[k,0]));
    const result=runEpisode({...spec,arm:'candidate'},{
      checkPurity:true,armFactory:(_,g,opts)=>{
        const policy=candidate(g,opts,stats);
        return {decide(p){
          const o=structuredClone(p.observation);
          for(const c of o.hands[o.viewer].cards) for(const f of ['rank','category'])
            Object.defineProperty(c,f,{get(){throw Error('concealed face accessed');}});
          Object.defineProperty(o,'partnerStyle',{get(){throw Error('withheld convention accessed');}});
          return policy.decide({...p,observation:o});
        }};
      },
    });
    assert.ok(result.valid && result.replay,JSON.stringify(result.invalidDetail));
    assert.equal(result.actionHash,expected.actionHash);
    assert.equal(result.finalStateHash,expected.finalStateHash);
    assert.deepEqual(stats,expected.stats);
  });
}
