import {test} from 'node:test'
import assert from 'node:assert/strict'
import {planetTurn} from './planet.mjs'
const start=()=>planetTurn({query:'Generate a Three.js game landscape with twin suns and five biomes like ZekNova'}).world
test('world and dispatch use Grid and the five settlements',()=>{
 const p=start()
 assert.equal(p.zones.length,5)
 assert.equal(p.engine,'sentinel-grid-neural-v0.1.4')
 assert.ok(p.target>=1&&p.target<=4)
 assert.ok(planetTurn({query:'Build a three D world'}).world)
})
test('combined edit leaves the remaining biomes and original untouched',()=>{
 const p=start()
 const n=planetTurn({query:'Add three aliens to the desert and make it sunset',planet:p}).world
 assert.equal(n.seed,p.seed)
 assert.equal(n.zones[1].aliens,7)
 assert.equal(p.zones[1].aliens,4)
 assert.equal(n.time,'sunset')
 for(const i of [0,2,3,4])assert.deepEqual(n.zones[i],p.zones[i])
 assert.match(planetTurn({query:'How many aliens are in the desert?',planet:n}).message,/7 aliens/)
})
test('targeted edits, limits and unrelated content',()=>{
 const p=start()
 const n=planetTurn({query:'Plant 500 trees in the wetlands and remove 2 houses in the arctic',planet:p}).world
 assert.equal(n.zones[4].trees,45)
 assert.equal(n.zones[3].houses,1)
 assert.equal(planetTurn({query:'Make a caption about a 3D game',planet:n}),undefined)
 assert.equal(planetTurn({query:'Create a 2D platformer'}),undefined)
 assert.equal(planetTurn({query:'Make it snow',planet:n}).world.weather,'snow')
})
