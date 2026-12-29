import {test} from 'node:test'
import assert from 'node:assert/strict'
import {landscape} from './world.mjs'
test('browser game prompt selects an original playable route',()=>{
 const request={query:'generate the game in the browser',history:[]}
 const a=landscape(request,11)
 assert.deepEqual(a,landscape(request,11))
 assert.equal(a.world.engine,'sentinel-grid-neural-v0.1.4')
 assert.equal(a.world.title,'Twinlight Isles')
 assert.ok(a.next.prompt)
})
test('each adjacent island can be reached with a center jump in either direction',()=>{
 for(let seed=1;seed<=30;seed++){
  const {world}=landscape({query:'Create a hard forest platformer',history:[]},seed)
  assert.equal(world.biome,3)
  for(let i=1;i<6;i++){
   const a=world.platforms[i-1],b=world.platforms[i]
   assert.ok(Math.abs(a.y-b.y)<=61)
   assert.equal(b.x-a.x,166)
   // At the 166px crossing, the player is still above either landing.
   const t=166/245
   assert.ok(615*t-750*t*t>Math.abs(a.y-b.y)+4)
  }
 }
})
test('game discussion and social requests stay in chat',()=>{
 for(const query of ['Explain how to create a game','Make a caption for my game','Do not build a game','How do I generate a landscape?'])
  assert.equal(landscape({query,history:[]}),undefined)
 assert.equal(landscape({query:'Generate the game',format:'post',history:[]}),undefined)
})
