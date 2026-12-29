import {randomInt} from 'node:crypto'
import {clans} from '../zeknova/observatory/world.js'
import {loadSentinelGridV014Kernel} from '../../platform/game-agnostic/src/neural/sentinel-grid-v0.1.4-kernel.mjs'
import {encodeGraph} from '../../platform/game-agnostic/src/neural/sentinel-grid-v011-adapters.mjs'

const names=Object.keys(clans)
const aliases=[/forest|mossreach|woods|jungle/,/desert|sunvault|dunes/,/highlands?|stormwatch|mountain/,/arctic|stillwater|tundra|ice biome/,/wetlands?|reedhaven|marsh|swamp/]
const limits={trees:45,aliens:16,houses:9,peaks:8}
const initial=[[16,5,3,1],[5,4,3,3],[6,5,2,5],[5,4,3,3],[12,6,3,1]]
const keys=Object.keys(limits)
const valid=(x,max)=>Number.isInteger(x)&&x>=0&&x<=max
let kernel
function plan(zones){
 // Rank four outbound bridges by population, housing and available vegetation.
 const edges=[],entities=zones.map(({trees,aliens,houses,peaks})=>[1,0,trees/45,aliens/16,peaks/8,0,1,1,1,1,0,houses/9,0,0])
 const choices=zones.slice(1).map(({trees,aliens,houses,peaks},i)=>{
  for(const k of [0,i+1])edges.push([5+i,k,1],[k,5+i,1])
  return {features:[0,1,trees/45,aliens/16,peaks/8,aliens/(houses+1),1,1,1,1,0,houses/9,(trees+aliens)/61,0]}
 })
 kernel??=loadSentinelGridV014Kernel()
 const {selectedAction}=kernel.infer(encodeGraph({entities,edges,choices}))
 return {target:selectedAction-4,engine:kernel.engineId}
}
export function planetTurn({query,planet:old,format,history=[]}){
 if(format&&!['chat','auto'].includes(format))return
 const q=query.toLowerCase().replace(/three[ -]d\b/g,'3d').replace(/three[ .]js/g,'three.js').replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/g,v=>String('zero one two three four five six seven eight nine ten'.split(' ').indexOf(v)))
 if(/\b(don't|do not|how to|explain|caption|script|post about|tutorial|2d)\b/.test(q))return
 const active=old?.kind==='planet'&&valid(old.seed,2147483647)&&old.zones?.length===5&&Array.isArray(old.zones)&&old.zones.every(z=>keys.every(k=>valid(z?.[k],limits[k])))
 const wants=/\b(3d|three.js|threejs|zek\s?nova|5 biomes|alien planet)\b/.test(q)
 const create=wants&&/\b(build|create|generate|open|launch|show|make|play|draw|render|design|start|landscape|world|game|planet)\b/.test(q)
 if(!active&&!create)return
 const fresh=!active||/\b(new world|new planet|reset world|start over|regenerate)\b/.test(q)
 const zones=initial.map((values,i)=>({name:names[i],clan:clans[names[i]][0],...Object.fromEntries(keys.map((key,j)=>[key,fresh?values[j]:old.zones[i][key]]))}))
 const world={kind:'planet',title:'Solara',seed:fresh?randomInt(1,2147483647):old.seed,zones,
  time:!fresh&&['day','sunset','night'].includes(old.time)?old.time:'day',
  weather:!fresh&&['clear','snow','rain'].includes(old.weather)?old.weather:'clear',
  speed:!fresh&&[0,.5,1,2].includes(old.speed)?old.speed:1,
  focus:!fresh&&valid(old.focus,4)?old.focus:-1}
 const changes=[]
 const apply=(key,v)=>{world[key]=v;changes.push(key+' → '+v)}
 if(active&&/^(how many|what|describe|tell me|which)\b/.test(q)&&/biome|population|residents|trees|aliens|houses|world|planet|clan|peak/.test(q)){
  const list=zones.filter((z,i)=>aliases[i].test(q))
  const count=zones.reduce((n,z)=>n+z.aliens,0)
  const question='Focus on '+(list[0]||zones[0]).name
  return {message:'Solara has '+count+' residents plus one courier. The weather is '+world.weather+'.\n'+(list.length?list:zones).map(z=>z.clan+' ('+z.name+') · '+z.aliens+' aliens, '+z.trees+' trees, '+z.houses+' houses, '+z.peaks+' peaks').join('\n'),next:{prompt:question,why:'Inspect the settlement up close.'}}
 }
 const command=/\b(add|plant|spawn|remove|put|build|create|more|less|fewer|double|clear|increase|decrease|give|place|set|make|delete|grow|populate|take away)\b/
 if(!/^(what|why|how many|tell me|describe)\b/.test(q)){
  if(/night|dark sky/.test(q))apply('time','night')
  else if(/sunset|dusk|evening/.test(q))apply('time','sunset')
  else if(/daytime|daylight|morning|\bday\b/.test(q))apply('time','day')
  if(/stop (the )?(rain|snow)|clear (sky|weather)|sunny/.test(q))apply('weather','clear')
  else if(/snow(ing|fall)?\b/.test(q))apply('weather','snow')
  else if(/rain(ing)?\b|storm\b/.test(q))apply('weather','rain')
  if(/pause|freeze motion/.test(q))apply('speed',0)
  else if(/resume|normal speed/.test(q))apply('speed',1)
  else if(/faster|speed up/.test(q))apply('speed',2)
  else if(/slow/.test(q))apply('speed',.5)
  if(/zoom out|overview|whole world|show all/.test(q))apply('focus',-1)
  for(const clause of q.split(/[,;]|\band then\b|\band (?=(?:add|plant|spawn|remove|build|put|place|double|focus|zoom|show|make|turn|set|clear|delete)\b)/)){
   const i=aliases.findIndex(re=>re.test(clause.replace(/\bmountains?\b(?=.*(?:arctic|desert|wetlands|forest))/g,'')))
   if(i>=0&&/focus|zoom|show me|take me|visit/.test(clause))apply('focus',i)
   if(!command.test(clause))continue
   for(const match of clause.matchAll(/(?:(\d+)\s+)?(?:more |new |extra |alien (?=trees))?(trees?|aliens?|houses?|huts?|mountains?|peaks?|residents?)\b/g)){
    const key=/tree/.test(match[2])?'trees':/alien|resident/.test(match[2])?'aliens':/house|hut/.test(match[2])?'houses':'peaks'
    if(key==='peaks'&&/mountain biome/.test(clause))continue
    if(fresh&&!match[1]&&!/add|more|plant|spawn/.test(clause))continue
    const amount=Number(match[1]??(key==='trees'?5:1))
    const targets=/every|each|all biomes/.test(clause)?zones:[zones[i>=0?i:world.focus>=0?world.focus:0]]
    for(const z of targets){
     const count=/remove|delete|fewer|less|decrease|take away|clear/.test(clause)?(/all |clear/.test(clause)?0:z[key]-amount):/double/.test(clause)?2*z[key]:/\bset\b|make it \d|exactly/.test(clause)&&match[1]?amount:z[key]+amount
     z[key]=Math.max(0,Math.min(limits[key],count))
     changes.push(z.clan+' · '+z[key]+' '+key)
    }
   }
  }
 }
 if(!fresh&&!changes.length&&!create){
  if(!command.test(q)&&!/\b(world|biomes?|aliens?|planet|landscape|controls|help)\b/.test(q))return
  return {next:{prompt:'Add 3 aliens to the desert and make it sunset',why:'Try a population and lighting edit together.'},message:'I left Solara unchanged. I can add or remove aliens, trees, houses and peaks by biome, change the light or weather, adjust movement speed, and focus the camera. Try “Add 3 aliens to the desert and make it sunset.”'}
 }
 Object.assign(world,plan(zones))
 const destination=zones[world.target]
 const message=(fresh?'I created Solara under twin suns. Tap each floating crystal to survey all five biomes. Drag to orbit and scroll to zoom. ':'')+changes.map(item=>item.startsWith('focus →')?'View · '+(zones[world.focus]?.clan||'Overview'):item).join(' • ')+(changes.length?'\n':'')+'Sentinel Grid selected the bridge from Mossreach to '+destination.clan+' for the gold courier.'
 return {world,message,next:{engine:world.engine,prompt:'Zoom in on '+destination.name+' and add 2 aliens to '+destination.name,why:'Inspect the settlement on the selected trade route.'}}
}
