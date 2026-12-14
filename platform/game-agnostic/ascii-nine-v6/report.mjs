import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {fixtures} from '../ascii-nine-v3/fixtures.mjs';
import {METRIC_SPEC} from '../stage3h-ascii-competence-v1/metrics.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const hash=file=>createHash('sha256').update(read(file)).digest('hex');
const saved=read('../ascii-nine-v5/episodes.jsonl').trim().split('\n').map(JSON.parse);
const metrics={
  cards:['teamScore','errorsUsed','criticalCardLosses'],
  rescue:['civiliansExtracted','missionDuration','teamCasualties','civilianDeaths','riskExposure','scoutingActions'],
};
const map=(keys,f)=>Object.fromEntries(keys.map(k=>[k,f(k)]));
const sum=(rows,f)=>rows.reduce((s,r)=>s+Number(f(r)),0);
const counters=['reviews','abstentions','oracle','nonPrime'];
const extra=['planned','fallbacks','overrides','disagreements'];

function record(dir,i){
  const {spec,stratum}=fixtures[i],game=spec.game;
  const arms=metrics[game]?['v5','planner','candidate']:['v5','candidate'];
  const results=map(arms,arm=>{
    const r=JSON.parse(readFileSync(dir+'/'+arm+'-'+i+'.json','utf8'));
    assert.deepEqual(r.spec,{...spec,arm});
    assert.equal(r.initialHash,saved[i].initialHash);
    const {status,replay,valid,actionHash,finalStateHash,outcome,p0Decisions,ticks}=r;
    const fields=[...new Set(['success','catastrophic',METRIC_SPEC[game].primary.field,...(metrics[game]??[])])];
    const stats=map(arm!=='v5' && metrics[game]?[...counters,...extra]:counters,k=>r.stats[k]);
    return {status,replay,valid,actionHash,finalStateHash,outcome,p0Decisions,ticks,stats,
      metrics:map(fields,k=>r.metrics[k]),rounds:r.metrics.roundResults??[]};
  });
  return {spec,stratum,initialHash:saved[i].initialHash,...results};
}

function compare(rows,game=null){
  const primary=game && METRIC_SPEC[game].primary;
  const keys=game?['v5','planner','candidate']:['v5','candidate'];
  const arms=map(keys,k=>{
    const total=f=>sum(rows,r=>r[k].stats[f]);
    return {successes:sum(rows,r=>r[k].metrics.success),
      catastrophic:sum(rows,r=>r[k].metrics.catastrophic),
      decisions:sum(rows,r=>r[k].p0Decisions),
      ...map(game && k!=='v5'?[...counters,...extra]:counters,total),
      ...(game?{mean:map([...metrics[game],'ticks'],f=>sum(rows,r=>f==='ticks'?r[k].ticks:r[k].metrics[f])/rows.length)}:{})};
  });
  const versus=map(keys.slice(0,-1),k=>{
    const diff=r=>primary.orientation*(r.candidate.metrics[primary.field]-r[k].metrics[primary.field]);
    return {changedPaths:sum(rows,r=>r.candidate.actionHash!==r[k].actionHash),
      gained:sum(rows,r=>r.candidate.metrics.success&&!r[k].metrics.success),
      lost:sum(rows,r=>!r.candidate.metrics.success&&r[k].metrics.success),
      ...(game?{primary:primary.field,better:sum(rows,r=>diff(r)>0),tied:sum(rows,r=>diff(r)===0),
        worse:sum(rows,r=>diff(r)<0)}:{})};
  });
  return {episodes:rows.length,arms,versus};
}

export function summarize(rows){
  assert.equal(rows.length,fixtures.length);
  assert.equal(rows.length,108);
  let verified=0;
  for(const [i,row] of rows.entries()){
    const {spec,stratum}=fixtures[i],target=metrics[spec.game];
    assert.deepEqual(row.spec,spec);
    assert.equal(row.stratum,stratum);
    assert.equal(row.initialHash,saved[i].initialHash);
    assert.equal(!!row.planner,!!target);
    for(const k of ['v5','candidate',...(target?['planner']:[])]){
      const r=row[k];
      assert.ok(r.replay && r.valid && r.status==='COMPLETED');
      assert.equal(typeof r.metrics.success,'boolean');
      for(const f of target??[]) assert.ok(Number.isFinite(r.metrics[f]));
      for(const v of Object.values(r.stats)) assert.ok(Number.isInteger(v)&&v>=0&&v<=r.p0Decisions);
      if(k==='v5'||!target){
        for(const key of ['actionHash','finalStateHash','p0Decisions','outcome']) assert.equal(r[key],saved[i].candidate[key]);
        for(const [f,v] of Object.entries(saved[i].candidate.metrics)) {
          if(f in r.metrics) assert.deepEqual(r.metrics[f],v);
        }
      }else{
        assert.equal(r.stats.planned+r.stats.fallbacks,r.p0Decisions);
        assert.ok(r.stats.overrides<=r.stats.reviews);
        if(k==='planner') assert.equal(r.stats.reviews,0);
      }
      verified++;
    }
  }
  const bundle=hash('../nine-experts-v3/bundle/nine.mjs');
  assert.equal(bundle,JSON.parse(read('../ascii-nine-v5/results.json')).bundle);
  return {population:'Stage 3H ASCII development',verifiedReplays:verified,bundle,
    inputs:map(['cards.mjs','model.mjs','rescue.mjs','controller.mjs','run.mjs',
      '../ascii-nine-v5/episodes.jsonl','../ascii-nine-v5/controller.mjs','../ascii-nine-v5/cards.mjs','../ascii-nine-v4/controller.mjs','../ascii-nine-v4/cards.mjs',
      '../ascii-nine-v3/controller.mjs'],hash),
    all:compare(rows),standard:compare(rows.filter(r=>r.stratum==='DEV_NORMAL')),
    stress:compare(rows.filter(r=>r.stratum!=='DEV_NORMAL')),
    standardByGame:map(Object.keys(METRIC_SPEC),g=>{
      const standard=rows.filter(r=>r.stratum==='DEV_NORMAL' && r.spec.game===g);
      assert.equal(standard.length,9);
      return map(['v5','candidate'],k=>sum(standard,r=>r[k].metrics.success));
    }),
    games:map(Object.keys(metrics),g=>compare(rows.filter(r=>r.spec.game===g),g))};
}

if(import.meta.main){
  const dir=process.argv[2];
  assert.ok(dir,'node report.mjs DIR');
  const rows=fixtures.map((_,i)=>record(dir,i));
  const report=summarize(rows);
  writeFileSync('episodes.jsonl',rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
  writeFileSync('results.json',JSON.stringify(report,null,2)+'\n');
}
