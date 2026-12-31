import {createHash} from 'node:crypto'
import {classifyMiloIntentLive} from '../../platform/game-agnostic/src/adapters/medallion-social-personality/index.js'
import {classifyExperienceIntent} from '../../platform/game-agnostic/src/adapters/experience-intent/index.js'
import {framePromptWithSlots} from '../../platform/game-agnostic/src/adapters/grid-slots/index.js'

// The model uses context length, never the text of earlier messages. Cache
// preflight results for /respond by digest without retaining the input text.
const cache=new Map()
export function inferIntent(query,historyLength=0){
 if(typeof query!=='string'||!query.trim()||query.length>4000||!Number.isInteger(historyLength)||historyLength<0||historyLength>12)
  throw Object.assign(Error('Invalid Milo input'),{status:400})
 const key=createHash('sha256').update(JSON.stringify([query,historyLength])).digest('hex')
 if(cache.has(key))return cache.get(key)
 const {selectedAction,headSha256,sentinelVersion,authority}=classifyMiloIntentLive({query,history:Array(historyLength)})
 const intent=Object.freeze({selectedAction,headSha256,sentinelVersion,authority})
 if(cache.size>=128)cache.delete(cache.keys().next().value)
 cache.set(key,intent)
 return intent
}

const options=[
 ['contrast',/^(?:high(?:er)? contrast|contrast|high contrast mode)$/],
 ['lessMotion',/^(?:(?:less|reduced?) motion|motion reduction|reduced motion mode)$/],
 ['larger',/^(?:larger|bigger|large|enlarged) (?:chat )?(?:text|font|type)(?: size)?$/],
 ['freeTab',/^(?:tab navigation|keyboard navigation|tab navigates controls|tab (?:to )?(?:move between|navigate) controls(?: instead of filling in prompts)?)$/]
]
// Only a complete, explicit, local request can authorize a preference write.
// Class predictions, quoted examples and generated text have no write authority.
export function accessCommand(query){
 const q=query.toLowerCase().trim().replace(/[.?!]+$/,'').replace(/^(?:milo,? |please |can you |could you |would you )+/,'').replace(/ (?:please|for me)$/,'')
 const direct=q.match(/^(enable|disable|switch on|switch off|turn on|turn off|use|let|allow) (?:the )?(.+)$/)
 const suffix=q.match(/^(?:switch|turn) (?:the )?(.+) (on|off)$/)
 if(direct||suffix){
  const option=options.find(([,re])=>re.test(direct?.[2]||suffix[1]))
  if(option)return {id:option[0],enabled:!/(?:disable|off)$/.test(direct?.[1]||suffix[2])}
 }
 if(/^(?:make (?:the )?(?:chat )?text (?:larger|bigger)|enlarge (?:the )?(?:chat )?text)$/.test(q))return {id:'larger',enabled:true}
 if(/^(?:reduce motion|(?:disable|turn off) (?:the )?animations)$/.test(q))return {id:'lessMotion',enabled:true}
 if(/^(?:restore|enable) tab (?:completion|suggestions)$/.test(q))return {id:'freeTab',enabled:false}
}

export function planIntent({query,historyLength,format='auto',activeProjectId=null,activeSlots=null,environment='sentinel-studio'}){
 const intent=inferIntent(query,historyLength)
 const experience=classifyExperienceIntent(query,{activeProjectId,format})
 const mentionsCyber=/\bcyber\s*grid\b/i.test(query)
 const resolvedSlots=activeSlots||mentionsCyber?[...(activeSlots||['sentinel-grid']),...(mentionsCyber?['cyber-grid']:[])]:null
 const gridFrame=resolvedSlots?framePromptWithSlots(query,{activeSlots:resolvedSlots,environment}):undefined
 if(!['auto','chat'].includes(format))return {intent,experience,...(gridFrame?{gridFrame}:{})}
 const access=accessCommand(query)
 if(access)return {intent,experience,access,...(gridFrame?{gridFrame}:{})}
 const q=query.toLowerCase().trim().replace(/[.?!]+$/,'')
 const explicitDraft=/\b(?:write|draft|caption|script|reply|post|explain|describe)\b/.test(q)
 if(!explicitDraft&&intent.selectedAction==='accessibility-ux-assist'){
  const prompt=/motion|animat|dizz|vertigo/.test(q)?'Enable reduced motion':
   /keyboard|\btab\b/.test(q)?'Enable Tab navigation':
   /contrast|glare|pale/.test(q)?'Enable high contrast':
   /font|small|larger|tiny|squint|lettering/.test(q)?'Enable larger chat text':null
  if(prompt)return {intent,experience,suggest:prompt,...(gridFrame?{gridFrame}:{})}
 }
 // Normalize a bounded set of navigation requests, never a free-form model action.
 if(intent.selectedAction==='execute-simulation-intent'){
  const target=q.match(/^(?:please )?(?:bring me to|pull up|open up|take me into|let me see) (?:the )?(enterprise grid|warehouse grid|civic grid|zeknova|enterprise office|aoe evidence review|cyber grid)$/)
  if(target)return {intent,experience,navigate:target[1],...(gridFrame?{gridFrame}:{})}
 }
 if(experience.requestedOutput==='interactive-create')return {intent,experience,generateWorld:true,...(gridFrame?{gridFrame}:{})}
 if(experience.requestedOutput==='interactive-edit')return {intent,experience,editWorld:true,...(gridFrame?{gridFrame}:{})}
 if(experience.requestedOutput==='interactive-resume')return {intent,experience,resumeWorld:true,...(gridFrame?{gridFrame}:{})}
 return {intent,experience,...(gridFrame?{gridFrame}:{})}
}
