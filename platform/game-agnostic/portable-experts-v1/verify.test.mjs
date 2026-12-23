import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { review } from './bundle/sentinel.mjs';
import { buildStage2L12World, deriveGroundTruth } from '../src/lab/stage2l12-nexus-semantic-grounding-and-observable-utility.js';

const read = name => readFileSync(new URL(name,import.meta.url),'utf8');
const example = JSON.parse(read('bundle/example.json'));
const report = JSON.parse(read('report.json'));
const sha = text => createHash('sha256').update(text).digest('hex');
function php(batch) {
  const code = String.raw`
    require 'sentinel.php';
    while (($line = fgets(STDIN)) !== false) {
      [$request,$history] = json_decode($line,true,512,JSON_THROW_ON_ERROR);
      try { $out = \SentinelGrid\Portable\Experts::review($request,$history); }
      catch (InvalidArgumentException $e) { $out = null; }
      echo json_encode($out,JSON_THROW_ON_ERROR),"\n";
    }`;
  return execFileSync('php',['-n','-r',code],{ cwd: new URL('bundle/',import.meta.url),
    input: batch.map(row => JSON.stringify(row)).join('\n')+'\n',encoding:'utf8',maxBuffer:8000000 })
    .trim().split('\n').map(s => JSON.parse(s));
}

test('portable builds match across all 4000 public worlds, with rolling memory', () => {
  for (const ext of ['php','mjs']) assert.equal(sha(read('bundle/sentinel.'+ext)),report.artifactSha256[ext]);
  let history = [], batch = [], expected = [], hits = 0, worse = 0, better = 0, ties = 0, holdHits = 0;
  for (let i=0; i<report.count; i++) {
    const c = buildStage2L12World('DISCOVERY',report.first+i);
    const { world: { entities, relations }, legalActions } = c;
    const request = { world:{ entities,relations }, legalActions, sequence:i, observationId:'case-'+i,
      primeActionId:legalActions.find(a => a.kind === 'HOLD').actionId };
    const result = review(request,history);
    assert.equal(result.selectedActionId,request.primeActionId);
    assert.equal(result.delegated,false);
    assert.equal(result.forge.orderStable,true);
    assert.notEqual(result.forge.replayExact,false);
    if (parseInt(sha(c.family+'|'+c.profile).slice(0,8),16)%5 === 0) {
      const truth = deriveGroundTruth(request.world,legalActions);
      const id = result.archimedes.proposedActionId;
      const utility = id === null ? 0 : truth.scored.find(t=>t.actionId===id).actionUtility;
      hits += utility === truth.optimalActionUtility;
      holdHits += truth.optimalActionUtility === 0;
      worse += utility < 0;
      better += utility > 0;
      ties += id === null;
    }
    batch.push([request,history]);
    expected.push(result);
    history = [...history.slice(-7), result.alexandria.record];
    if (batch.length === 200 || i+1 === report.count) {
      php(batch).forEach((actual,j) => assert.deepEqual(actual,expected[j]));
      batch = []; expected = [];
    }
  }
  for (const [key,n] of Object.entries({ hits,holdHits,better,worse,ties })) assert.equal(n,report.evaluation[key]);
});

test('history is portable, bounded and never changes action scores or selection', () => {
  const first = review(example);
  const r = first.alexandria.record;
  const next = { ...example, observationId:'next', sequence:example.sequence+1 };
  const history = [r,r,{...r,revision:'stale',observationId:'stale'},
    {...r,sequence:next.sequence,observationId:'future'}, {...r,observationId:'next'}];
  const result = review(next,history);
  assert.equal(result.alexandria.neighbors.length,1);
  assert.equal(result.archimedes.focus,'comparison-and-replay');
  assert.deepEqual(result.archimedes.scores, first.archimedes.scores);
  assert.deepEqual(php([[next,history]])[0],result);
});

test('abstain on a tie and keep untrusted strings out of SVG', () => {
  const hold = example.legalActions.find(a=>a.kind==='HOLD');
  const request = { ...example, legalActions:[hold,{...hold,actionId:'<script>'}],primeActionId:'<script>' };
  const out = review(request);
  assert.equal(out.archimedes.proposedActionId,null);
  assert.equal(out.selectedActionId,request.primeActionId);
  assert.doesNotMatch(out.picasso.svg,/script/);
  assert.deepEqual(php([[request,[]]])[0],out);
});

test('reject invalid menus, values and history', () => {
  const invalid = [
    [{...example,primeActionId:'unknown'},[]],
    [{...example,legalActions:[]},[]],
    [{...example,legalActions:[...example.legalActions,...example.legalActions]},[]],
    [{...example,sequence:-1},[]],
    [example,Array(129).fill(null)],
  ];
  const bad = structuredClone(example);
  bad.world.entities[0].demand = -1;
  invalid.push([bad,[]]);
  invalid.forEach(args=>assert.throws(()=>review(...args)));
  assert.ok(php(invalid).every(x=>x===null));
});
