import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {fixtures} from './fixtures.mjs';
import {METRIC_SPEC,metricValue} from '../stage3h-ascii-competence-v1/metrics.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const hash=data=>createHash('sha256').update(data).digest('hex');
const versions=['baseline','prime','v2','v3'];
const map=(keys,fn)=>Object.fromEntries(keys.map(k=>[k,fn(k)]));
const sum=(rows,f)=>rows.reduce((n,r)=>n+Number(f(r)),0);
const fields=game=>{
  const {primary,secondary}=METRIC_SPEC[game];
  return [...new Set([primary.field,'success','catastrophic',...secondary.map(([name])=>name)])];
};

function compact({spec,stratum,...results}){
  const arms=map(versions,key=>{
    const {status,replay,valid,actionHash,finalStateHash,initialHash,p0Decisions,outcome,stats,metrics}=results[key];
    assert.equal(results[key].spec.arm,key==='baseline'?'STRONGEST_NATIVE':key);
    assert.equal(initialHash,results.baseline.initialHash);
    const row={status,replay,valid,actionHash,finalStateHash,p0Decisions,outcome,metrics:map(fields(spec.game),f=>metrics[f]??null)};
    if(stats){
      const {reviewMs,...counts}=stats;
      row.stats=counts;
    }
    return row;
  });
  return {spec,stratum,initialHash:results.baseline.initialHash,...arms};
}

function totals(rows){
  return {episodes:rows.length,arms:map(versions,k=>({
    successes:sum(rows,r=>r[k].metrics.success),
    catastrophic:sum(rows,r=>r[k].metrics.catastrophic),
    decisions:sum(rows,r=>r[k].p0Decisions),
    ...(k==='baseline'?{}:{
      reviewedEpisodes:sum(rows,r=>r[k].stats.reviews>0),
      ...map(['reviews','changed','abstentions','nonPrime'],f=>sum(rows,r=>r[k].stats[f])),
    }),
  })),v3:{
    ...map(['screened','v3Plans','plans','oracle'],f=>sum(rows,r=>r.v3.stats[f])),
    versus:map(versions.slice(0,-1),k=>({
      changedPaths:sum(rows,r=>r.v3.actionHash!==r[k].actionHash),
      changedStates:sum(rows,r=>r.v3.finalStateHash!==r[k].finalStateHash),
      gained:sum(rows,r=>r.v3.metrics.success&&!r[k].metrics.success),
      lost:sum(rows,r=>!r.v3.metrics.success&&r[k].metrics.success),
    })),
  }};
}

function byGame(rows,game){
  const {field,orientation}=METRIC_SPEC[game].primary;
  const delta=r=>orientation*(metricValue(r.v3,field)-metricValue(r.baseline,field));
  return {...totals(rows),primary:{field,orientation,
    better:sum(rows,r=>delta(r)>0),worse:sum(rows,r=>delta(r)<0),tied:sum(rows,r=>delta(r)===0)},
    means:map(fields(game).filter(f=>!['success','catastrophic'].includes(f)),f=>map(versions,k=>{
      const values=rows.map(r=>metricValue(r[k],f));
      return values.includes(null)?null:sum(values,v=>v)/values.length;
    }))};
}

export function summarize(rows){
  assert.equal(rows.length,108);
  assert.equal(new Set(rows.map(r=>JSON.stringify(r.spec))).size,108);
  for(const [i,r] of rows.entries()){
    const {baseline,spec,stratum}=fixtures[i];
    assert.deepEqual(r.spec,spec);
    assert.equal(r.stratum,stratum);
    assert.equal(r.initialHash,baseline.initialHash);
    for(const f of ['actionHash','finalStateHash']) assert.equal(r.baseline[f],baseline[f]);
    for(const f of fields(spec.game)) assert.equal(r.baseline.metrics[f],baseline.metrics[f]??null);
    for(const arm of versions){
      const a=r[arm];
      assert.ok(a.valid && a.replay && a.status==='COMPLETED');
      assert.notEqual(metricValue(a,METRIC_SPEC[spec.game].primary.field),null);
      if(a.stats) assert.ok(a.stats.changed<=a.stats.reviews && a.stats.reviews<=a.p0Decisions);
    }
  }
  const bundles=map(['v2','v3'],v=>{
    const path='../nine-experts-'+v+'/';
    const digest=hash(read(path+'bundle/nine.mjs'));
    assert.equal(digest,JSON.parse(read(path+'result.json')).inputs['bundle/nine.mjs']);
    return digest;
  });
  const normal=rows.filter(r=>r.stratum==='DEV_NORMAL');
  const factory=rows.filter(r=>r.spec.game==='factory');
  return {population:'Stage 3H development',bundles,verifiedReplays:rows.length*versions.length,
    all:totals(rows),normal:totals(normal),
    games:map(Object.keys(METRIC_SPEC),g=>byGame(normal.filter(r=>r.spec.game===g),g)),
    factoryAll:byGame(factory,'factory'),
    factoryStrata:map([...new Set(factory.map(r=>r.stratum))],s=>byGame(factory.filter(r=>r.stratum===s),'factory'))};
}

if(import.meta.main){
  const dir=process.argv[2];
  assert.ok(dir,'usage: node report.mjs OUTPUT_DIR');
  const rows=fixtures.map((_,i)=>compact(JSON.parse(readFileSync(dir+'/'+i+'.json','utf8'))));
  const result=summarize(rows);
  writeFileSync('episodes.jsonl',rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
  writeFileSync('results.json',JSON.stringify(result,null,2)+'\n');
}
