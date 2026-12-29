import {randomInt} from 'node:crypto'
import {loadSentinelGridV014Kernel} from '../../platform/game-agnostic/src/neural/sentinel-grid-v0.1.4-kernel.mjs'
import {encodeGraph} from '../../platform/game-agnostic/src/neural/sentinel-grid-v011-adapters.mjs'
import {rank} from './next.mjs'

let kernel
export function landscape({query,format,history},seed=randomInt(1,2147483647)){
 if(format&&!['auto','chat'].includes(format))return
 const q=query.toLowerCase()
 const prior=history.filter(m=>m.role==='user').map(m=>m.content).join(' ').toLowerCase()
 const subject=/\b(game|landscape|terrain|platformer|canvas|gameplay|playable world|game world)\b/
 if(/\b(don't|do not|explain|how to|how do|caption|script|post about|review|tutorial|without generating)\b/.test(q))return
 if(!(/\b(generate|build|make|create|play|open|draw|render|design|launch|regenerate|show)\b/.test(q)&&subject.test(q)
   ||subject.test(prior)&&/\b(make it|generate it|regenerate|new layout|change it|play it|turn it into)\b/.test(q)))return
 const theme=[...(prior+' '+q).matchAll(/desert|dune|ice|snow|frozen|forest|jungle|woodland|alien|sci-fi|space|volcanic|lava/g)].at(-1)?.[0]||'alien'
 const biome=/desert|dune/.test(theme)?1:/ice|snow|frozen/.test(theme)?2:/forest|jungle|woodland/.test(theme)?3:/lava|volcanic/.test(theme)?4:0
 const title=['Twinlight Isles','Amber Mesa','Frostfall','Emerald Reach','Ember Rift'][biome]
 let n=seed
 const rand=()=>((n=Math.imul(1664525,n)+1013904223>>>0)/4294967296)
 const hard=/hard|challenging|difficult/.test(q)
 const routes=Array.from({length:4},()=>{
  let y=370
  return Array.from({length:6},(_,i)=>{
   y=Math.max(255,Math.min(410,y+Math.round((rand()-.56)*108)))
   return {x:85+i*166,y,w:i===0||i===5?164:Math.floor((hard?88:116)+rand()*24)}
  })
 })
 const edges=[],entities=[[1,0,1,1,0,+hard,1,1,1,1,0,1,0,0]]
 const choices=routes.map((r,i)=>{
  const climb=r.slice(1).reduce((s,p,j)=>s+Math.abs(p.y-r[j].y),0)/300
  const gap=r.slice(1).reduce((s,p,j)=>s+166-(p.w+r[j].w)/2,0)/400
  const variety=(Math.max(...r.map(p=>p.y))-Math.min(...r.map(p=>p.y)))/155
  edges.push([0,i+1,1],[i+1,0,1])
  return {features:[0,1,1-gap,.3,climb,gap,1,.5,1,1,0,variety,1-Math.abs((hard?.8:.45)-(gap+climb)/2),0]}
 })
 kernel??=loadSentinelGridV014Kernel()
 const {selectedAction}=kernel.infer(encodeGraph({entities,edges,choices}))
 const world={title,biome,seed,platforms:routes[selectedAction-1],route:selectedAction,engine:kernel.engineId}
 const next=rank(['Generate a snowy game landscape','Build a volcanic game landscape','Create a forest platformer','Generate a desert game landscape'].filter((_,i)=>[2,4,3,1][i]!==biome).map((prompt,i)=>({prompt,why:'Try a new biome with a different crossing.',fit:5,value:5-i,effort:1})),query,title)
 return {world,next}
}
