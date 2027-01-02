import {decodeLook} from './world-art.js'
import {spawnPlan} from './world-passes.js'
import {launchJump,courseStep,planarMotion,animateHazards} from './physics.js'
import {offset} from './streets.js'
import {district,createPopulation,advance,clockHour} from './population.js'
import {IR_VERSION,validateIR,validateWorldLaunch,stepIR,createRuntimeState,applyTypedPatch} from '/zeroshot/ir-schema-validator.mjs'
import {sceneFor} from './world-scene.js'
import {attachWorldEditor} from './world-editor.js'

const prefix='sentinel:world:1:'
const load=id=>JSON.parse((globalThis.xlnStorage??localStorage).getItem(prefix+id)||'null')
export function savedWorlds(){
 return (globalThis.xlnStorage?.keys()??Object.keys(localStorage)).filter(k=>k.startsWith(prefix)).flatMap(k=>{
  try{const {id,ir,updated,origin}=load(k.slice(prefix.length));return [{id,title:ir.title,updated,origin}]}catch{return []}
 }).sort((a,b)=>b.updated-a.updated)
}
function check(ir){
 if(JSON.stringify(ir).length>180000)throw Error('World specification too large')
 const result=validateIR(ir)
 if(!result.valid||result.isClarification)throw Error(result.errors[0]||ir.clarificationQuestion)
 if(!['simulation','game'].includes(ir.domain)){
  const playable=validateIR({...ir,domain:'simulation'})
  if(!playable.valid)throw Error(playable.errors[0])
 }
 if(ir.controls.some(c=>!ir.rules.some(r=>r.trigger==='action'&&(!r.when||r.when==='always'||r.when===c?.actionId)))){
  throw Error('The generated scene has an unconnected control. Try specifying what each action changes.')
 }
 if(ir.rules.some(r=>r.effects.some(e=>['filter','clamp'].includes(e.op))))throw Error('This scene requires an unsupported rule.')
 if(ir.rules.some(r=>['edit','drag'].includes(r.trigger)||!Array.isArray(r.effects))||
    ir.controls.some(c=>!c?.actionId||typeof c.actionId!=='string')||
    ir.entities.some(e=>Object.hasOwn(Object.prototype,e.id))||
    ir.resources?.some(r=>Object.hasOwn(Object.prototype,r.id))||
    (ir.state?.groundY!=null&&!Number.isFinite(ir.state.groundY)))throw Error('Unsupported world fields or controls')
}
export function prepareDistrict(prompt,plan,direction){
 const {ir,config}=district(prompt,plan,IR_VERSION)
 return fresh(ir,'Cinema Grid', {ground:0x8db799,light:0xffd398,night:config.hour===21,sunset:config.hour===18,wet:config.rain,texture:true,...direction,sculpt:plan.sculpt,backdrop:'open',config})
}
function fresh(ir,origin,direction,start){
 check(ir)
 const dark=!ir.state?.navigation&&ir.rules.some(r=>r.effects.some(e=>e.op==='reveal_timer'))
 return {id:crypto.randomUUID(),ir,origin,population:direction?.config?createPopulation(direction.config):undefined,rt:start??createRuntimeState(ir,direction?.seed),dark,time:0,yaw:0,first:dark||!!ir.state?.firstPerson,direction,night:!!direction?.night,fog:!!direction?.fog,snow:!!(ir.state?.snow||direction?.snow),muted:false}
}
export function prepareWorld(source,direction,outputs){
 if(typeof source==='string'){
  const s=load(source)
  if(!s)throw Error('Saved world unavailable')
  check(s.ir)
  if(s.population&&!s.direction.config.graph){
   const old=s.direction.config
   const updated=prepareDistrict(s.ir.title,{...old,week:undefined},s.direction)
   updated.ir.title+=' · Street version'
   return {...updated,night:s.night,muted:s.muted}
  }
  return s
 }
 const launch=validateWorldLaunch(source)
 if(!launch.valid)throw Error(launch.errors[0])
 // Generated coordinates may place a player inside a pickup or below the floor.
 const {ir,contacts,yaw}=outputs?.physics??spawnPlan(structuredClone(source))
 const state=fresh(ir,'Generated',direction,outputs?.mechanics.start)
 state.spawn={yaw:state.dark?0:yaw??0,contacts:contacts||[]}
 if(contacts)state.contacts=contacts
 if(!state.dark&&yaw!=null)state.yaw=yaw
 return state
}
function available(ir,rt,e){
 const step=ir.state?.composition?.steps.find(s=>s.id===e.id)
 if(step)return step.guards.every(g=>g.op==='=='?rt.resources[g.target]===g.value:rt.resources[g.target]>=g.value)
 if(!Array.isArray(ir.state?.spatialStages)||e.role!=='target')return true
 const index=Number(e.id.slice(4))
 const stage=ir.state.spatialStages.find(g=>rt.resources.progress<g.end)
 return stage&&index>=stage.start&&index<stage.end
}
// Keep the activity log out of the saved world and the animation loop.
function miloActivity(root,signal){
 const panel=document.createElement('details')
 panel.className='worldMilo'
 panel.innerHTML=`<summary aria-label="Milo's asset and save updates">
 <svg viewBox="0 0 52 50" width="44" height="44" aria-hidden="true">
 <path d="M17 15L12 6M35 15l5-9" stroke="#fff" stroke-width="3"/>
 <g fill="#78ffed"><circle cx="12" cy="5" r="4"/><circle cx="40" cy="5" r="4"/><rect x="0" y="21" width="52" height="16" rx="6"/></g>
 <rect x="4" y="10" width="44" height="37" rx="16" fill="#eaf9ff"/>
 <rect x="8" y="15" width="36" height="27" rx="12" fill="#07192c"/>
 <path d="M14 28q4-8 8 0m8 0q4-8 8 0m-16 5q4 5 8 0" fill="none" stroke="#78ffed" stroke-width="2.8" stroke-linecap="round"/></svg>
 <span><strong>Milo</strong><span class="chargeBattery" role="img" aria-label="Generating assets"><i></i></span><time></time><span class="miloLine" role="status" aria-live="polite"></span></span></summary>
 <ol aria-label="Recent world activity"></ol>`
 root.append(panel)
 const line=panel.querySelector('.miloLine'),time=panel.querySelector('time'),log=panel.querySelector('ol')
 const clock=new Intl.DateTimeFormat(undefined,{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
 let timer
 signal.addEventListener('abort',()=>clearTimeout(timer),{once:true})
 function say(message){
  if(signal.aborted||line.textContent===message)return
  line.textContent=message
  const row=document.createElement('li')
  row.textContent=clock.format(Date.now())+'  ·  '+message
  log.prepend(row)
  if(log.children.length>24)log.lastChild.remove()
  panel.classList.remove('quiet')
  clearTimeout(timer)
  timer=setTimeout(()=>panel.classList.add('quiet'),6500)
 }
 function saved(ok){
  time.textContent=ok?'Saved locally '+clock.format(Date.now()):'Save failed'
  panel.classList.toggle('unsaved',!ok)
 }
 // A manual refinement can overlap the automatic world stream.
 let pending=0
 function beginCharge(){
  pending++
  panel.classList.add('charging')
  return ()=>panel.classList.toggle('charging',--pending>0)
 }
 return {say,saved,beginCharge}
}
export function mountWorld(host,s,hooks){
 const {ir}=s
 const root=document.createElement('section')
 root.className='worldStage'
 const playback=(header=false)=>`<button data-toggle ${header?'data-pause':''} aria-label="Pause" title="Pause"><svg data-control="pause" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path fill="white" d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg><svg data-control="play" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path fill="white" d="M6 3l15 9-15 9z"/></svg></button><button data-restart aria-label="Restart" title="Restart"><svg data-control="rotate-ccw" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M3 11a9 9 0 1 1 2 7M3 4v7h7"/></svg></button>`
 root.innerHTML=`<div class="worldHeader"><div><small></small><h2></h2><p></p></div>
 <nav aria-label="World controls"><button data-library aria-label="My worlds" title="My worlds"><i data-lucide="globe" aria-hidden="true"></i><i data-lucide="circle-user-round" aria-hidden="true"></i></button>${playback(true)}<button data-tools>Settings</button></nav></div>
 <div class="worldTools" hidden><button data-sprint>Sprint</button><button data-view>Camera</button><button data-edit>Edit</button><button data-light>Lighting</button><button data-weather>Snow</button><button data-fog>Fog</button><button data-travel>Fast travel</button><button data-sound>Sound</button><button data-mark>Checkpoint</button><button data-back>Rewind</button><button data-copy>Duplicate</button><button data-reset>Restart</button></div>
 <div class="worldCue"><span role="status"></span><div class="worldPlayback" hidden>${playback()}</div></div><div class="worldFoot"><div><b></b><small></small><div class="worldActions"></div></div><div class="worldPad"></div></div>`
 const get=q=>root.querySelector(q),btn=k=>get('[data-'+k+']')
 const pop=s.population,config=s.direction?.config
 // A scene title must never choose a vehicle model or controls.
 const shoulder=!pop&&ir.entities.some(e=>e.role==='player')&&
  /\b(?:flight controls|fly forward|steer (?:a |the )?(?:spaceship|aircraft|starship))\b/i.test(s.prompt||'')
 const nav=ir.state?.navigation
 const course=ir.state?.track
 const track=course?.mode==='twoLane'&&course.half===2&&Number.isFinite(course.start)&&course.start>0&&course.start<=48&&course.speed===4&&course
 const view=sceneFor(root,ir,{...s.direction,shoulder,track},pop,hooks.outputs),canvas=view.canvas
 const editor=attachWorldEditor({
  scene:view.scene,getCamera:()=>view.camera,getCanvas:()=>canvas,floor:view.floor,
  worldKey:'world_'+(s.id||ir.title||'scene'),
  onChange:(items,placed)=>{if(placed)milo.say(`Placed ${placed.kind} (${items.length} custom props).`)}
 })
 const comparison=ir.state?.comparison
 const board=comparison&&document.createElement('section')
 function showChoice(c){
  board.replaceChildren()
  const line=(tag,text)=>{
   const node=document.createElement(tag)
   node.textContent=text
   board.append(node)
   return node
  }
  line('strong',s.choicePath?.join(' → ')||'Choose an option below')
  if(c&&comparison.display==='rectangle'){
   const {x,y}=comparison.dimensions[ir.controls.indexOf(c)]
   const scale=145/Math.max(...comparison.dimensions.flatMap(d=>[d.x,d.y]))
   const shape=line('div','')
   shape.style.width=x*scale+'px'
   shape.style.height=y*scale+'px'
   line('span',x+' × '+y)
  }else if(c)line('div',c.outcome)
  for(const r of ir.resources){
   const value=s.rt.resources[r.id]
   line('label',r.label+'  '+value+' '+(r.unit||''))
   if(comparison.display==='bars'){
    const bar=line('progress','')
    bar.max=Math.max(1,...Object.values(s.rt.resources).map(Math.abs))
    bar.value=Math.abs(value)
   }
  }
 }
 if(board){
  board.className='worldComparison'
  board.setAttribute('aria-live','polite')
  root.append(board)
  showChoice(ir.controls.find(c=>c.label===s.choicePath?.at(-1))??(comparison.display==='rectangle'?ir.controls[0]:null))
 }
 const monitor=!board&&s.direction?.system?liveMonitor(get('.worldHeader>div'),s):null
 host.append(root)
 window.lucide?.createIcons()
 const controller=new AbortController(),keys=new Set()
 const milo=miloActivity(root,controller.signal)
 milo.say('I loaded your world. You can play now.')
 const on=(o,event,fn)=>o.addEventListener(event,fn,{signal:controller.signal})
 const player=ir.entities.find(e=>e.role==='player'),pos=()=>s.rt.entities[player.id].position
 const motion=planarMotion()
 if(player)canvas.dataset.physics="acceleration, drag, collisions and camera springs"
 const planting=ir.state?.harvest
 const limit=planting?.fence?Math.max(12,...planting.plants.map(p=>Math.abs(p.z)+3))-.55:
  ir.state?.freeRoam&&s.direction?.roam?.flowers?Infinity:Math.max(12,...ir.entities.map(e=>Math.max(Math.abs(e.position[0]),Math.abs(e.position[2]))+4))
 let audio,paused=false,last=performance.now(),frame,drag,cueUntil=0,nextSound=0,failed=false
 view.watch({signal:controller.signal,say:message=>milo.say(message),prompt:s.prompt||ir.objective,
  active:()=>!document.hidden&&!paused&&!s.dark&&s.rt.status==='running'&&!controller.signal.aborted})
 let liftStart=-Infinity
 let requirement='',requirementUntil=0
 const cue=get('.worldCue span'),tools=get('.worldTools')
 function save(){
  s.updated=Date.now()
  try{(globalThis.xlnStorage??localStorage).setItem(prefix+s.id,JSON.stringify(s));milo.saved(true);failed=false;return true}
  catch{
   if(!failed){milo.saved(false);milo.say('I couldn’t save this world. Check browser storage.')}
   failed=true;return false
  }
 }
 const toggles=root.querySelectorAll('[data-toggle]')
 const playbackMenu=get('.worldPlayback')
 let playbackState
 function syncPlayback(){
  const ended=s.rt.status!=='running'
  const state=ended?'ended':paused?'paused':'playing'
  if(state===playbackState)return
  playbackState=state
  playbackMenu.hidden=state==='playing'
  for(const toggle of toggles){
   toggle.hidden=ended
   toggle.title=paused?'Resume':'Pause'
   toggle.setAttribute('aria-label',toggle.title)
  }
 }
 function pause(value){
  last=performance.now()
  paused=value;keys.clear();motion.stop();drag=null
  syncPlayback()
  if(value){audio?.suspend();save()}else if(!s.muted)audio?.resume()
 }
 function unlock(){
  if(s.muted||!window.AudioContext||paused)return
  audio??=new AudioContext()
  if(audio.state==='suspended')audio.resume()
 }
 function direction(){
  if(!player)return
  const [x,,z]=pos()
  let best
  const delivery=ir.state?.collection?.destination
  const returning=delivery&&ir.state.collection.spots.every(id=>!s.rt.entities[id].active)
  for(const e of ir.entities){
   if(!available(ir,s.rt,e)||!s.rt.entities[e.id].active||(returning?e.id!==delivery:e.role!=='target'))continue
   const [a,,b]=s.rt.entities[e.id].position,d=Math.hypot(a-x,b-z)
   if(!best||d<best.d)best={entity:e,d,angle:Math.atan2(a-x,z-b)+s.yaw}
  }
  // Locked objectives can leave the player with no target. Only direct
  // them to a station that replenishes a currently insufficient resource.
  if(!best&&ir.state?.composition){
   const missing=new Set()
   for(const step of ir.state.composition.steps){
    if(!step.once||!s.rt.entities[step.id]?.active)continue
    for(const guard of step.guards)if(guard.op==='>='&&s.rt.resources[guard.target]<guard.value)missing.add(guard.target)
   }
   for(const e of ir.entities){
    if(e.role!=='landmark'||!s.rt.entities[e.id].active||!available(ir,s.rt,e))continue
    const refill=ir.rules.some(r=>(r.when===e.id||r.near===e.id)&&r.effects.some(effect=>
     missing.has(effect.target)&&effect.op==='set'&&effect.value>s.rt.resources[effect.target]))
    if(!refill)continue
    const [a,,b]=s.rt.entities[e.id].position,d=Math.hypot(a-x,b-z)
    if(!best||d<best.d)best={entity:e,d,angle:Math.atan2(a-x,z-b)+s.yaw}
   }
  }
  return best
 }
 function harborCue(bell){
  if(!audio||s.muted||paused)return
  const t=audio.currentTime,dir=direction(),pan=audio.createStereoPanner()
  pan.pan.value=bell?Math.sin(dir?.angle||0):0
  pan.connect(audio.destination)
  const tones=bell?[740,1482,2035]:[104,208,312]
  tones.forEach((hz,i)=>{
   const osc=audio.createOscillator(),gain=audio.createGain()
   osc.frequency.value=hz
   const level=(bell?.14/(1+(dir?.d||0)*.08):.17)/(1+i)
   gain.gain.setValueAtTime(0,t)
   gain.gain.linearRampToValueAtTime(level,t+(bell?.005:.055))
   if(!bell)gain.gain.setValueAtTime(level,t+.34)
   gain.gain.exponentialRampToValueAtTime(.0001,t+(bell?1.65:.72))
   osc.connect(gain).connect(pan)
   osc.start(t);osc.stop(t+1.7)
  })
 }
 function ping(){
  if(!audio||s.muted||paused)return
  const dir=direction(),t=audio.currentTime,osc=audio.createOscillator(),gain=audio.createGain(),pan=audio.createStereoPanner()
  pan.pan.value=Math.sin(dir?.angle||0)
  osc.frequency.setValueAtTime(490,t);osc.frequency.exponentialRampToValueAtTime(980,t+.052)
  gain.gain.setValueAtTime(.14/(1+(dir?.d||0)*.13),t);gain.gain.exponentialRampToValueAtTime(.0001,t+.28)
  osc.connect(gain).connect(pan).connect(audio.destination);osc.start();osc.stop(t+.3)
 }
 function event(ev){
  const rt=s.rt=stepIR(ir,s.rt,ev)
  rt.trace=rt.trace.slice(-24)
  if(rt.trace.at(-1)?.appliedRules.length)monitor?.record(ev)
  if(player&&rt.state.lastVisualCue==='lift'){
   if(ir.state?.course){launchJump(s,pos());motion.stop()}
   else liftStart=s.time
  }
  if(rt.state.lastVisualCue){cueUntil=s.time+2;delete rt.state.lastVisualCue}
  if(rt.state.lastAudioCue){nav&&/horn/.test(rt.state.lastAudioCue)?harborCue(false):ping();delete rt.state.lastAudioCue}
  if(rt.status!=='running')save()
 }
 function act(c){
  if(paused||s.rt.status!=='running')return
  if(nav)last=performance.now()
  const picking=ir.state?.harvest&&c.actionId==='pick'
  const inspecting=picking||ir.state?.journal&&c.actionId==='inspect'
  const nearby=inspecting&&direction()
  const metric=picking?'picked':'discoveries'
  const before=s.rt.resources[metric]
  unlock();event({type:'action',actionId:c.actionId})
  if(inspecting){
   const count=s.rt.resources[metric],total=ir.resources.find(r=>r.id===metric).max
   if(count>before){
    const recorded=save()
    if(recorded)milo.say((picking?'Picked ':'I saved ')+(nearby?.entity.label||'a discovery')+' · '+count+' / '+total)
   }else milo.say(nearby?'Move within 2 m of '+nearby.entity.label+'.':picking?'Harvest complete. Keep exploring!':'Your journal is complete. Keep exploring!')
   return
  }
  requirementUntil=0
  if(c.outcome&&s.rt.trace.at(-1)?.appliedRules.length){
   get('p').textContent=board?ir.objective:c.outcome
   if(board){
    s.choicePath=[...(s.choicePath||[]),c.label].slice(-4)
    showChoice(c)
   }
  }
  if(!s.rt.trace.at(-1)?.appliedRules.length){
   const gates=ir.rules.filter(r=>r.trigger==='action'&&(!r.when||r.when==='always'||r.when===c.actionId)&&r.guards?.length)
   if(gates.length){
    const label=id=>ir.resources.find(r=>r.id===id)?.label||id
    requirement='Requires '+gates.map(r=>r.guards.map(g=>label(g.target)+' '+g.op+' '+label(g.value)).join(' and ')).join(' or ')
    const mission=ir.state?.collection
    if(mission?.interaction){
     const left=mission.spots.length-s.rt.resources.score
     requirement=left?'Collect '+left+' more before using '+mission.interaction.key:'Move within 2 m of the '+ir.entities.find(e=>e.id===mission.destination).label
    }
    if(ir.state?.activation)requirement='Move within 2 m of an offline station'
    requirementUntil=s.time+2.5
   }
  }
  save()
 }
 const overlap=(p,e)=>[0,2].every(k=>Math.abs(p[k]-s.rt.entities[e.id].position[k])<(player.size[k]+e.size[k])/2)
 const stepUpHeight=(p)=>{
  if(!player||ir.state?.course)return null
  const baseY=player.position[1]
  let top=baseY+editor.elevationAt(p[0],p[2],Math.max(0,p[1]-baseY))
  for(const e of ir.entities){
   if(e===player||!e.solid||!s.rt.entities[e.id].active)continue
   if(overlap(p,e)){
    const ep=s.rt.entities[e.id].position,eTop=ep[1]+e.size[1]/2+player.size[1]/2
    if(e.size[1]<=1.35&&eTop-p[1]<=.82)top=Math.max(top,eTop)
   }
  }
  return top
 }
 function move(dt){
  const axis=(a,b)=>Number(keys.has(a))-Number(keys.has(b))
  if(shoulder)s.yaw+=axis('a','d')*dt*2.1
  const sprinting=Boolean(s.sprinting||keys.has('shift'))
  const baseSpeed=(s.rt.resources.brake?2:5)*(sprinting?1.65:1)
  const x=shoulder?0:axis('d','a'),z=axis('s','w'),speed=baseSpeed/Math.max(1,Math.hypot(x,z))
  const sn=Math.sin(s.yaw),cs=Math.cos(s.yaw)
  const p=pos()
  if((x||z)&&s.rt.resources.countdown!=null)s.startedAt??=s.time
  if(Number.isFinite(liftStart)){
   const t=Math.min(1,Math.max(0,(s.time-liftStart)/1.2))
   p[1]=player.position[1]+8*t*(1-t)
   if(t===1)liftStart=-Infinity
  }
  if(track){
   const lane=s.rt.resources.lane===1?track.half:-track.half
   p[0]+=Math.max(-dt*12,Math.min(dt*12,lane-p[0]))
   if(s.rt.state.moving)p[2]=Math.max(-track.start,p[2]-track.speed*dt)
  }else if(!s.flight){
   motion.step(p,(x*cs+z*sn)*speed,(z*cs-x*sn)*speed,dt,limit,
    point=>editor.isBlocked(point[0],point[2],Math.max(0,p[1]-player.position[1]))||planting?.plants.some(t=>Math.hypot(point[0]-t.x,point[2]-t.z)<.55)||ir.entities.some(e=>{
     if(e===player||!e.solid||!s.rt.entities[e.id].active||!overlap(point,e))return false
     const ep=s.rt.entities[e.id].position,eTop=ep[1]+e.size[1]/2+player.size[1]/2
     return !(e.size[1]<=1.35&&eTop-p[1]<=.82)
    }))
   if(!Number.isFinite(liftStart)){
    const targetY=stepUpHeight(p)
    if(targetY!=null)p[1]+=(targetY-p[1])*Math.min(1,16*dt)
   }
  }
  if(ir.state?.course){
   const landing=courseStep(s,p)
   if(landing==='miss'){
    keys.clear();motion.stop()
    requirement='Missed the landing · Back on safe ground'
    requirementUntil=s.time+1.4
   }
   if(landing!=='ground')return
  }
  const contacts=ir.entities.filter(e=>e!==player&&s.rt.entities[e.id].active&&overlap(p,e)).map(e=>e.id)
  for(const id of contacts)if(!s.contacts?.includes(id))event({type:'collision',targetId:id})
  s.contacts=contacts
 }
 function update(now){
  const elapsedMs=Math.max(0,now-last)
  const dt=Math.min(.08,elapsedMs/1000);last=Math.max(last,now)
  if(!paused&&s.rt.status==='running'){
   s.time+=dt
   if(pop){
    const open=ir.entities.map(e=>s.rt.entities[e.id].active)
    advance(pop,config,open,dt,s.snow||s.fog||s.direction.wet)
   }
   const st=s.rt.state
   if(st.visibilityTimerMs>0){
    st.visibilityTimerMs=Math.max(0,st.visibilityTimerMs-(nav?elapsedMs:dt*1000))
    st.wallsVisible=st.visibilityTimerMs>0
   }
   if(pop)get('.worldPad').hidden=!pop.explorer
   // Free 3D views turn around the vertical axis. Keep lane controls separate.
   if(!track)s.yaw+=(Number(keys.has('left'))-Number(keys.has('right')))*dt*2.1
   if(pop?.explorer){
    const v=pop.explorer,axis=(a,b)=>Number(keys.has(a))-Number(keys.has(b))
    const dx=axis('d','a'),dz=axis('s','w'),speed=dt*5/Math.max(1,Math.hypot(dx,dz))
    const angle=s.yaw+v.angle
    for(const [dir,amount] of [[angle,dz],[angle+Math.PI/2,dx]]){
     if(!amount)continue
     const next=offset(v.pos,dir,amount*speed)
     let blocked=false,room=-1
     for(const [i,b] of config.graph.buildings.entries()){
      const x=next[0]-b.center[0],z=next[1]-b.center[1]
      const u=Math.abs(x*Math.cos(b.angle)-z*Math.sin(b.angle)),w=x*Math.sin(b.angle)+z*Math.cos(b.angle)
      if(u>5.8||Math.abs(w)>4.3)continue
      if(u>5.15||w>3.7||(w> -4.3&&w< -3.7&&(u>.8||!s.rt.entities['stop'+i].active&&pop.room!==i))||
       (w>=-3.7&&(u>3.05||w>2)))blocked=true
      if(w> -4)room=i
     }
     if(!blocked){v.pos=next;pop.room=room}
    }
   }else if(pop&&pop.room>=0){
    const axis=(a,b)=>Number(keys.has(a))-Number(keys.has(b))
    pop.panX=Math.max(-2.7,Math.min(2.7,(pop.panX||0)+axis('d','a')*dt*3))
    pop.panZ=Math.max(-2,Math.min(2,(pop.panZ||0)+axis('w','s')*dt*3))
   }
   animateHazards(ir,s.rt,s.time)
   if(player)move(dt)
   const elapsed=s.rt.resources.countdown==null?s.time:s.time-(s.startedAt??s.time)
   if(Math.floor(elapsed)>s.rt.tick){event({type:'tick'});save()}
   if(nav&&s.time>=nextSound){
    s.beaconAt=s.time
    nextSound=s.time+2.4
    cueUntil=s.time+.55
    if(nav.bell)harborCue(true)
   }
   if(s.dark&&s.time>nextSound){ping();nextSound=s.time+.85;cueUntil=s.time+.45}
  }
  const dir=direction(),status=s.rt.status
  const delivery=ir.state?.collection?.destination
  if(delivery&&status==='won'&&ir.state.collection.interaction){
   const label=ir.entities.find(e=>e.id===delivery)?.label
   const summary='Mission complete · '+label+' · '+ir.state.collection.spots.length+' / '+ir.state.collection.spots.length
   if(get('p').textContent!==summary)get('p').textContent=summary
  }
  if(delivery&&status==='running'){
   const ready=ir.state.collection.spots.every(id=>!s.rt.entities[id].active)
   const label=ir.entities.find(e=>e.id===delivery)?.label
   const action=ir.state.collection.interaction
   const objective=!ready?ir.objective:action?
    (dir?.d<=2?'Press '+action.key+' to '+action.verb+' now.':'Return to the '+label+' and press '+action.key+' to '+action.verb+'.'):
    'Return to the '+label+' to finish.'
   if(get('p').textContent!==objective)get('p').textContent=objective
   if(ready)cueUntil=s.time+1
  }
  if((ir.state?.journal||ir.state?.harvest)&&!dir&&status==='running'){
   const message=(ir.state.harvest?'Harvest':'Journal')+' complete · Keep exploring freely.'
   if(get('p').textContent!==message)get('p').textContent=message
  }
  if(ir.state?.composition&&dir&&status==='running'){
   const step=ir.state.composition.steps.find(t=>t.id===dir.entity.id)
   const hint=ir.state.harvest?'Optional · Press E to pick':step.key==='touch'?'Approach':'Press '+step.key+' near'
   const text=(ir.state.journal?'Optional · ':'')+hint+' '+dir.entity.label+' · '+dir.d.toFixed(1)+' m'
   if(get('p').textContent!==text)get('p').textContent=text
  }
  if(Array.isArray(ir.state?.spatialStages)&&status==='running'){
   const stage=ir.state.spatialStages.find(g=>s.rt.resources.progress<g.end)
   if(stage){
    const text=(stage.space?'Press Space nearby to ':'')+stage.verb+' · '+stage.label+' · '+(s.rt.resources.progress-stage.start)+' / '+(stage.end-stage.start)
    if(get('p').textContent!==text)get('p').textContent=text
   }
  }
  const mission=ir.state?.activation
  if(mission&&status==='running'){
   const instruction=s.rt.resources.battery<=mission.cost?'Return to the '+mission.pad+' to recharge. Another activation will drain your battery.':
    dir?.d<=2?'Press Space to activate this '+mission.item+' (−'+mission.cost+' battery).':ir.objective
   if(get('p').textContent!==instruction)get('p').textContent=instruction
  }
  syncPlayback()
  const message=status!=='running'?(nav?(status==='won'?'Dock reached':'Reef struck'):(status==='won'?'Complete':'Try again')):paused?'Paused':s.time<requirementUntil?requirement:s.time<cueUntil&&dir?
   ['↑','↗','→','↘','↓','↙','←','↖'][(Math.round(dir.angle*4/Math.PI)%8+8)%8]+'  '+dir.d.toFixed(1)+' m':''
  if(cue.textContent!==message)cue.textContent=message
  let metrics=(ir.resources||[]).filter(r=>(!track||r.id!=='lane')&&(!ir.state?.composition||!r.id.startsWith('done')||(!ir.state.freeRoam&&r.max>1))).map(r=>(r.label||r.id)+' '+s.rt.resources[r.id]+(ir.entities.some(e=>e.metric===r.id)?'':' / '+r.max)).join('   ·   ')
  if(pop){
   const a=pop.actors[pop.follow],hour=clockHour(pop,config)
   const time=String(Math.floor(hour)).padStart(2,'0')+':'+String(Math.floor(hour%1*60)).padStart(2,'0')
   metrics=time+' · '+(a?a.mode+' '+(a.id+1)+' → '+config.venues[a.goal].name+' · '+a.task:pop.room>=0?config.venues[pop.room].name+' · '+pop.actors.filter(x=>x.inside===pop.room).length+' inside':pop.actors.length+' travelers · '+pop.arrivals+' arrivals')
   const leg=pop.actors[0].leg??0,session=config.week?.sessions[Math.floor(leg/4)*3+leg%4]
   const route=config.week?' · Day '+(1+Math.floor(leg/4))+' → '+(leg%4===3?'Return':config.week.places[session[1]]):''
   get('.worldFoot small').textContent=pop.actors.filter(x=>x.blocked).length+' queued · '+pop.boarded+' boarded · '+pop.diverted+' diverted'+route
   if(pop.reviewing)get('p').textContent=Object.entries(pop.audit).map(([k,v])=>k+' '+v).join(' · ')+' · '+config.source
  }
  if(nav&&dir){
   const ms=s.rt.state.visibilityTimerMs||0
   metrics='Dock '+dir.d.toFixed(1)+' m · '+(ms?'Reefs visible '+(ms/1000).toFixed(1)+' s':'Reefs hidden')
  }
  if(board)metrics=ir.resources.map(r=>r.label+' '+s.rt.resources[r.id]+' '+(r.unit||'')).join(' · ')
  if(get('.worldFoot b').textContent!==metrics)get('.worldFoot b').textContent=metrics
  monitor?.draw()
  view.draw(s)
  frame=requestAnimationFrame(update)
 }
 get('h2').textContent=ir.title;get('p').textContent=ir.objective
 get('small').textContent=s.origin+'  /  World'
 get('.worldFoot small').textContent=board?'Choose below or use number keys':track?'Space or tap to start and switch lanes':shoulder?'← → Turn · ↑ ↓ Fly forward / reverse · Drag to turn':(player?'← → Turn · ↑ ↓ Move · ':'')+'Drag to turn'
 function focus(){canvas.focus({preventScroll:true})}
 const shortcuts=new Map()
 for(const c of ir.controls){
  const b=document.createElement('button')
  b.textContent=[c.label||c.actionId,c.key].filter(Boolean).join(' · ')
  b.onclick=()=>{act(c);focus()};get('.worldActions').append(b)
  if(c.key)shortcuts.set(String(c.key).toLowerCase().replace(/^space$/,' '),c)
 }
 if(pop){
  const add=(label,handler)=>{
   const button=document.createElement('button')
   button.textContent=label
   button.onclick=()=>{handler(button);save();focus()}
   get('.worldActions').append(button);return button
  }
  const venue=document.createElement('select')
  venue.ariaLabel='Destination'
  config.venues.forEach((v,i)=>venue.add(new Option(v.name,i)))
  get('.worldActions').append(venue)
  const normal=()=>{pop.explorer=null;pop.reviewing=false;get('p').textContent=ir.objective;reviewButton.textContent='Review'}
  add('Walk',()=>{
   normal();pop.follow=-1;pop.room=-1;s.yaw=0
   const b=config.graph.buildings[Number(venue.value)]
   pop.explorer={pos:offset(b.center,b.angle,-7),angle:b.angle+Math.PI}
   get('p').textContent='WASD or arrows to walk · Drag to turn · Walk through the door'
  })
  add('Inside',()=>{
   normal();pop.follow=-1;pop.room=Number(venue.value)
  })
  add(pop.closed>=0?'Open road':'Block road',b=>{
   const index=config.graph.edges.findIndex(e=>!e.foot&&(e.from===Number(venue.value)||e.to===Number(venue.value)))
   pop.closed=pop.closed<0?index:-1
   b.textContent=pop.closed<0?'Block road':'Open road'
  })
  add('Follow',()=>{
   normal();pop.room=-1
   const types=[...new Set(pop.actors.map(a=>a.mode))]
   const next=types.indexOf(pop.actors[pop.follow]?.mode)+1
   pop.follow=pop.actors.findIndex(a=>a.mode===types[next%types.length])

  })
  add('Overview',()=>{normal();pop.room=-1;pop.overhead=pop.follow<0&&!pop.overhead;pop.follow=-1})
  add(pop.peak?'Normal flow':'Rush hour',b=>{pop.peak=!pop.peak;b.textContent=pop.peak?'Normal flow':'Rush hour'})
  const reviewButton=add(pop.reviewing?'Hide review':'Review',b=>{pop.explorer=null;pop.reviewing=!pop.reviewing;b.textContent=pop.reviewing?'Hide review':'Review';get('p').textContent=ir.objective})
 }
 function steer(k){
  if(paused||s.rt.status!=='running')return
  // Register even a quick tap between animation frames.
  if(!keys.has(k)&&['a','d','left','right'].includes(k))s.yaw+=(k==='a'||k==='left')?.055:-.055
  keys.add(k)
 }
 const aliases={arrowup:'w',arrowdown:'s',arrowleft:track?'a':'left',arrowright:track?'d':'right'}
 const key=e=>aliases[e.key.toLowerCase()]||e.key.toLowerCase()
 on(canvas,'keydown',e=>{
  const k=key(e)
  if(e.ctrlKey||e.metaKey||e.altKey)return
  if(k==='r'&&(nav||paused||s.rt.status!=='running')){e.preventDefault();if(!e.repeat)btn('reset').click();return}
  if(k==='left'||k==='right'){
   e.preventDefault();e.stopPropagation()
   if(!e.repeat){unlock();steer(k)}
   return
  }
  if(!shortcuts.has(k)&&!['a','d','w','s','p'].includes(k))return
  e.preventDefault();e.stopPropagation();unlock()
  if(shoulder&&['a','d','w','s'].includes(k)){
   steer(k)
  }else if(shortcuts.has(k)){if(!e.repeat)act(shortcuts.get(k))}
  else if(k==='p'){if(!e.repeat)pause(!paused)}
  else keys.add(k)
 })
 on(window,'keyup',e=>keys.delete(key(e)))
 on(canvas,'blur',()=>{keys.clear();motion.stop()})
 on(canvas,'webglcontextlost',event=>{
  event.preventDefault()
  pause(true)
  hooks.notify('Graphics interrupted. Your progress is saved.')
 })
 on(canvas,'webglcontextrestored',()=>hooks.notify('Graphics restored. Press play to resume.'))
 on(window,'blur',()=>pause(true))
 on(document,'visibilitychange',()=>{if(document.hidden)pause(true)})
 on(window,'pagehide',save)
 on(document,'focusin',e=>{if(!root.contains(e.target))pause(true)})
 on(canvas,'pointerdown',e=>{unlock();drag=e.clientX;canvas.setPointerCapture(e.pointerId)})
 on(canvas,'pointermove',e=>{if(drag!=null&&!paused){s.yaw-=(e.clientX-drag)*.008;drag=e.clientX}})
 on(canvas,'lostpointercapture',()=>drag=null)
 if(!track&&(player||pop))for(const [k,label] of Object.entries({left:'←',w:'↑',s:'↓',right:'→'})){
  const b=document.createElement('button');b.textContent=label;b.ariaLabel=({left:'Turn left',right:'Turn right',w:shoulder?'Fly forward':'Move forward',s:'Reverse'})[k]
  b.onpointerdown=e=>{unlock();b.setPointerCapture(e.pointerId);steer(k)}
  b.onlostpointercapture=()=>keys.delete(k)
  get('.worldPad').append(b)
 }
 function settings(){
  btn('sound').textContent=s.muted?'Unmute':'Mute'
  btn('sprint').hidden=!player;btn('sprint').textContent=s.sprinting?'Sprint: ON':'Sprint'
  btn('view').hidden=!player&&!pop;btn('view').textContent=s.isometric?'Isometric':s.first?'First person':(shoulder?'Shoulder view':'Chase view')
  btn('edit').textContent=editor.active?'Edit: ON':'Edit'
  btn('light').textContent=s.night?'Daylight':'Night'
  btn('weather').textContent=s.snow?'Stop snow':'Snow'
  btn('fog').textContent=s.fog?'Clear fog':'Fog'
  btn('travel').hidden=!player
  btn('back').disabled=!s.checkpoint
 }
 function edit(k,v){
  s[k]=v
  if(k==='muted'){if(v)audio?.suspend();else unlock()}
  settings();save()
 }
 const dispose=()=>{
  editor.dispose()
  save();cancelAnimationFrame(frame);controller.abort();audio?.close();view.dispose();root.remove()
 }
 btn('library').onclick=hooks.library
 for(const toggle of toggles)toggle.onclick=()=>{pause(!paused);focus()}
 for(const restart of root.querySelectorAll('[data-restart]'))restart.onclick=()=>btn('reset').click()
 btn('tools').onclick=()=>{tools.hidden=!tools.hidden;focus()}
 btn('sprint').onclick=()=>{edit('sprinting',!s.sprinting);milo.say(s.sprinting?'Sprint enabled (1.65× speed).':'Walking pace restored.');focus()}
 btn('edit').onclick=()=>{
  const on=editor.toggle()
  settings()
  milo.say(on?'Edit mode on. Click the ground to place stairs, platforms, trees, or lanterns.':'Edit mode off.')
 }
 btn('view').onclick=()=>{
  if(!s.isometric&&!s.first){s.isometric=true;s.first=false}
  else if(s.isometric){s.isometric=false;s.first=!!player}
  else{s.isometric=false;s.first=false}
  settings();save();focus()
 }
 btn('travel').onclick=()=>{
  if(!player)return
  const dir=direction(),p=pos()
  if(dir?.e){
   const target=s.rt.entities[dir.e.id].position
   const dx=target[0]-p[0],dz=target[2]-p[2],d=Math.hypot(dx,dz)||1
   const stop=Math.max(1.2,(player.size[0]+dir.e.size[0])/2+.55)
   p[0]=Math.max(-limit,Math.min(limit,target[0]-(dx/d)*stop))
   p[2]=Math.max(-limit,Math.min(limit,target[2]-(dz/d)*stop))
   p[1]=stepUpHeight(p)??player.position[1]
   motion.stop();milo.say('Fast-traveled to '+dir.e.label+'.')
  }else milo.say('No active objective to fast-travel to.')
  focus()
 }
 for(const [k,field] of Object.entries({light:'night',sound:'muted',weather:'snow',fog:'fog'})){
  btn(k).onclick=()=>{edit(field,!s[field]);focus()}
 }
 btn('mark').onclick=()=>{
  const {checkpoint,...snapshot}=s
  s.checkpoint=structuredClone(snapshot);settings()
  if(save())milo.say('I saved your checkpoint.');focus()
 }
 btn('back').onclick=()=>hooks.open({...structuredClone(s.checkpoint),checkpoint:s.checkpoint})
 btn('copy').onclick=()=>{
  const copy=structuredClone(s)
  copy.id=crypto.randomUUID();copy.ir.title=ir.title+' · Copy';delete copy.checkpoint
  hooks.open(copy)
 }
 btn('reset').onclick=()=>{
  const start={...fresh(ir,s.origin,s.direction),id:s.id,muted:s.muted,checkpoint:s.checkpoint}
  if(pop||ir.domain!=='game')return hooks.open(start)
  // Restart gameplay without tearing down the renderer or aborting the
  // original world ticket. Keep both finished and in-flight image passes.
  Object.assign(s,start)
  delete s.flight;delete s.safePlatform
  delete s.startedAt
  s.contacts=[...(s.spawn?.contacts||[])]
  s.yaw=s.spawn?.yaw??0
  delete s.beaconAt
  liftStart=-Infinity
  cueUntil=nextSound=requirementUntil=0
  audio?.close();audio=undefined
  tools.hidden=true
  get('p').textContent=ir.objective
  pause(false);settings();unlock();focus()
  cancelAnimationFrame(frame);update(last);save()
 }
 settings();focus();save();update(last)
 // Optional modeling runs after launch. Leaving this world cancels its request.
 let imageVersion=0
 // Manual art takes precedence over any slower automatic frames for this world.
 let manualArt=false
 if(location.hostname==='127.0.0.1'&&location.port==='4351'&&!window.xlnStorage){
  const open=document.createElement('button')
  open.textContent='Environment art'
  tools.append(open)
  const panel=document.createElement('dialog')
  panel.className='worldArtDialog'
  panel.innerHTML=`<form>
   <strong>Environment art</strong>
   <label>Image source<select>
    <option value="codex">ChatGPT · Codex image generation</option>
    <option value="dreamshaper-lcm">DreamShaper · local</option>
    <option value="qwen-image">Qwen-Image · local refinement</option>
    <option value="krea">Krea MCP · completed job</option>
    <option value="file">Import image · local file</option>
   </select></label>
   <label>Scene description<textarea maxlength="4000" rows="4"></textarea></label>
   <label hidden>Krea job ID<input autocomplete="off" maxlength="128"></label>
   <label hidden>Panorama<input type="file" accept="image/png,image/jpeg,image/webp"></label>
   <small></small>
   <div><button type="button">Cancel</button><button type="submit">Generate</button></div>
  </form>`
  root.append(panel)
  const form=panel.firstElementChild
  const [source,brief,job,file,cancel,submit]=form.elements
  brief.value=(s.prompt||ir.title||ir.objective||'').slice(0,4000)
  const sync=()=>{
   const k=source.value==='krea',f=source.value==='file'
   for(const [control,show] of [[job,k],[file,f],[brief,!k&&!f]]){
    control.parentElement.hidden=!show
    control.required=show
   }
   submit.textContent=k||f?'Import':'Generate'
   panel.querySelector('small').textContent=k?'Reads an existing job using your linked Krea account. No new job is submitted.':
    f?'Use a wide PNG, JPEG or WebP under 12 MB.':source.value==='codex'?'Sends this description to Codex and uses your account allowance.':'Runs on this Mac. You can keep playing while it renders.'
  }
  source.onchange=sync
  cancel.onclick=()=>panel.close()
  panel.onkeydown=e=>e.stopPropagation()
  open.onclick=()=>{sync();panel.showModal()}
  form.onsubmit=async e=>{
   e.preventDefault()
   const provider=source.value,signal=controller.signal
   const chosen=file.files[0]
   const finishCharge=milo.beginCharge()
   panel.close();tools.hidden=true;focus();open.disabled=true
   milo.say('I’m preparing your environment art. Keep playing.')
   try{
    let data
    if(provider==='file'){
     if(!chosen||chosen.size>=12000000)throw Error()
     const reader=new FileReader()
     const url=await new Promise((resolve,reject)=>{
      reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(chosen)
     })
     data={imageBase64:url.split(',')[1],mimeType:chosen.type,layout:'panorama',provider}
    }else{
     const response=await fetch('/zeroshot/api/studio-image',{method:'POST',signal,
      headers:{'Content-Type':'application/json'},body:JSON.stringify(provider==='krea'?{provider,jobId:job.value.trim()}:{provider,prompt:brief.value.trim()})})
     if(!response.ok)throw Error()
     data=await response.json()
     if(data.error){milo.say(data.error);return}
    }
    if(await applyImage(data,true)){
     canvas.dataset.imageState='ready'
     canvas.dataset.imageSource=provider
     root.querySelector('.worldImagePreview')?.remove()
     get('small').textContent=source.selectedOptions[0].textContent+' applied'
    }
   }catch{if(!signal.aborted)milo.say('I couldn’t load that image. Your world is unchanged.')}
   finally{finishCharge();open.disabled=false}
  }
 }
 async function applyImage(event,manual=false){
  if(!manual&&manualArt)return false
  const revision=manual?imageVersion:++imageVersion
  const look=await decodeLook(event)
  if(controller.signal.aborted||(!manual&&revision!==imageVersion)){look.dispose();return false}
  view.layer.reference(look)
  if(manual){manualArt=true;imageVersion++}
  view.changed()
  if(event.status!=='preview')milo.say('I applied the new environment art.')
  return true
 }
 async function construct({ticket,status,provider='qwen-image'}){
  const label=get('small'),title=label.textContent,signal=controller.signal
  const names={codex:'ChatGPT','dreamshaper-lcm':'DreamShaper','qwen-image':'Qwen-Image','qwen-image-edit':'Qwen-Image Edit','alibaba-wanx-cloud':'Wanx'}
  const name=names[provider]||provider
  let image=status==='pending'?'Refining with '+name:'',parts=0,stage='Playable'
  const update=()=>{if(!signal.aborted&&!manualArt)label.textContent=[title,stage,image].filter(Boolean).join(' · ')}
  if(!ticket){milo.say('Extra art is busy. You can keep playing.');return}
  const finishCharge=milo.beginCharge()
  milo.say('I’m checking the scene for extra details.')
  update()
  const history=s.direction.construction=[]
  const preview=document.createElement('img')
  preview.className='worldImagePreview'
  preview.alt='Live image reference'
  let retained=''
  const keepPreview=()=>{
   if(manualArt||!retained||signal.aborted)return
   image=retained+' kept'
   milo.say('I kept the last usable preview in this session.')
   canvas.dataset.imageState='retained'
   preview.remove()
   update()
  }
  // Bound memory to the current decode and the newest queued frame.
  let decoding,queued
  async function drainImages(){
   while(queued&&!signal.aborted){
    const event=queued
    queued=null
    await refine(event)
   }
   decoding=null
  }
  async function refine(event){
   const source=event.provider||provider
   const providerName=names[source]||source
   const partial=event.status==='preview'
   try{
    if(!await applyImage({...event,provider:source})||signal.aborted)return
    if(partial){
     image=retained=providerName+' preview '+event.step+'/'+event.total
     canvas.dataset.imageState='preview'
     milo.say('I applied '+image+'.')
     preview.src='data:'+event.mimeType+';base64,'+event.imageBase64
     root.append(preview)
    }else{
     retained=''
     preview.remove()
     image=providerName+' applied'
     canvas.dataset.imageState='ready'
    }
   }catch{image=retained}
   update()
  }
  try{
   const response=await fetch('/zeroshot/api/world-look',{method:'POST',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket})})
   if(!response.ok)throw Error('Art service unavailable')
   const reader=response.body.pipeThrough(new TextDecoderStream()).getReader()
   let pending=''
   while(true){
    const {value,done}=await reader.read()
    if(done)break
    pending+=value
    const lines=pending.split('\n');pending=lines.pop()
    for(const line of lines){
     signal.throwIfAborted()
     if(!line)continue
     const event=JSON.parse(line)
     if(['cast','design','part'].includes(event.type)){
      view.layer.apply(event)
      view.changed()
      history.push(event)
      const before=parts
      parts=Number(canvas.dataset.artParts||0)
      if(event.type==='cast')milo.say('I’m checking '+event.groups.length+' object groups.')
      if(event.type==='design')milo.say('I’m building the 3D details.')
      if(parts>before&&event.part){
       const name=String(event.part.name||event.part.component||'3D detail').slice(0,40)
       milo.say('I added '+name+' · '+parts+' '+(parts===1?'part':'parts')+' loaded.')
      }
      if(event.type==='design'&&!parts)stage='Building models'
      if(parts)stage=parts+(parts===1?' part built':' parts built')
     }else if(event.type==='image'&&!manualArt){
      // Decode off the stream reader so geometry and saves never wait for pixels.
      if(['ready','preview'].includes(event.status)){
       queued=event
       decoding??=drainImages()
      }else{image=retained;milo.say('Extra art is unavailable. You can keep playing.')}
     }else if(event.type==='incomplete'||event.status==='expired'){stage='Partial detail';milo.say('Some details didn’t load. The world is still playable.')}
     else if(event.type==='complete'){
      stage=parts?parts+' parts built':'Playable'
      if(save())milo.say(parts?'I saved '+parts+' 3D '+(parts===1?'part.':'parts.'):'I saved your world.')
      canvas.dataset.artComplete=String(parts>0)
     }
     update()
    }
   }
   if(!signal.aborted)save()
  }catch{
   if(!signal.aborted){save();milo.say('Detail loading stopped. You can keep playing.')}
   image=retained;update()
  }finally{
   try{await decoding;keepPreview()}finally{finishCharge()}
  }
 }
 async function refineGeometry(prompt,source){
  const status=get('small'),label=status.textContent
  const finishCharge=milo.beginCharge()
  milo.say('I’m refining the 3D surfaces.')
  status.textContent=label+' · Refining geometry…'
  try{
   const response=await fetch('/zeroshot/api/sculpt',{method:'POST',signal:controller.signal,
    headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt,ir:source})})
   if(!response.ok)throw Error('Geometry unavailable')
   const plan=await response.json()
   if(controller.signal.aborted)return
   if(!plan.nodes?.length)throw Error('No surface details')
   view.applyGeometry(plan)
   view.changed()
   s.direction.sculpt=plan
   if(save())milo.say('I saved the new surface details.')
   status.textContent=label
  }catch{
   if(!controller.signal.aborted)status.textContent=label+' · Extra geometry unavailable'
  }finally{finishCharge()}
 }
 return {dispose,id:s.id,focus,construct,applyImage,refineGeometry,activate(){focus();pause(false)},command(query){
  const q=query.toLowerCase().trim().replace(/[.!]$/,'')
  const edits={'make it nighttime':['night',true],'night':['night',true],'daylight':['night',false],'make it snow':['snow',true],'stop snow':['snow',false],'add fog':['fog',true],'clear fog':['fog',false],'first person':['first',true],'chase view':['first',false]}
  if(q==='restart'){btn('reset').click();return true}
  if(Object.hasOwn(edits,q))edit(...edits[q])
  else if(['pause','resume'].includes(q))pause(q==='pause')
  else return false
  if(q!=='pause')pause(false)
  focus();return true
 },patch(patch){
  const result=applyTypedPatch(ir,patch)
  if(!result.applied)throw Error(result.errors.join(', '))
  const next=result.ir;check(next)
  if(pop&&JSON.stringify(next.entities)!==JSON.stringify(ir.entities))throw Error('District destinations must stay connected. Create a new district to change its layout.')
  const rt=createRuntimeState(next)
  for(const e of next.entities){
   const old=ir.entities.find(o=>o.id===e.id)
   if(old&&JSON.stringify(old)===JSON.stringify(e))rt.entities[e.id]=s.rt.entities[e.id]
  }
  for(const r of next.resources)if(Object.hasOwn(s.rt.resources,r.id))rt.resources[r.id]=Math.max(r.min,Math.min(r.max,s.rt.resources[r.id]))
  rt.tick=s.rt.tick
  rt.state={...s.rt.state,...Object.fromEntries(Object.entries(next.state||{}).filter(([k,v])=>ir.state?.[k]!==v))}
  return hooks.open({...s,ir:next,rt})
 }}
}

// Observe the generated runtime. No example IDs, simulated scores or extra rules.
export function liveMonitor(host,s){
 const {ir,direction}=s,system=direction.system
 const player=ir.entities.find(e=>e.role==='player')
 const spatial=player&&/distance|clearance|route|nearest/i.test(system)
 const story=ir.domain==='writing'||/choice|inspection|discover|gesture|deadline|ending/i.test(system)
 const resources=ir.resources||[],history=s.observations??=[]
 const panel=document.createElement('details'),title=document.createElement('summary')
 panel.className='liveMonitor';panel.open=matchMedia('(min-width: 680px) and (min-height: 550px)').matches
 const graph=document.createElement('canvas'),caption=document.createElement('div')
 graph.width=384;graph.height=128;graph.setAttribute('aria-hidden','true')
 panel.append(title,graph,caption);host.append(panel)
 panel.title=system
 const ctx=graph.getContext('2d')
 ctx.scale(2,2)
 const mint='#77ffe2',gold='#ffcd72',blue='#92caff'
 function point(x,y,color,size=3){
  ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,size,0,2*Math.PI);ctx.fill()
 }
 function line(points,color){
  ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=1.6
  for(const [x,y] of points)ctx.lineTo(x,y)
  ctx.stroke()
 }
 function record(ev){
  const values=resources.map(r=>s.rt.resources[r.id])
  if(ev.type==='tick'&&history.length&&values.every((v,i)=>v===history.at(-1).values[i]))return
  const name=ir.controls.find(c=>c.actionId===ev.actionId)?.label||ev.actionId||ev.targetId||ev.type
  history.push({name,values})
  if(history.length>32)history.shift()
  last=-1
 }
 let last=-1
 if(!history.length)record({type:'Start'})
 const trail=[]
 function route(){
  const position=e=>s.rt.entities[e.id].position
  const [x,,z]=position(player)
  const obstacles=/clearance/i.test(system)
  const objects=ir.entities.filter(e=>e!==player&&e.shape!=='plane'&&s.rt.entities[e.id].active)
  const targets=objects.filter(e=>available(ir,s.rt,e)).filter(e=>obstacles?(e.solid||/freight|hazard|obstacle/i.test(e.id+' '+e.role))&&position(e)[2]<=z:e.role==='target')
  if(ir.state?.activation&&s.rt.resources.battery<=ir.state.activation.cost)targets.length=0
  if(!targets.length&&!obstacles)targets.push(...objects.filter(e=>e.role==='landmark'))
  const distance=e=>{
   const [a,,b]=position(e)
   const gap=(v,k)=>Math.max(0,Math.abs(v)-(obstacles?(e.size[k]+player.size[k])/2:0))
   return Math.hypot(gap(x-a,0),gap(z-b,2))
  }
  const nearest=targets.sort((a,b)=>distance(a)-distance(b))[0]
  const scale=29/Math.max(1,...[player,...objects].map(e=>Math.max(Math.abs(position(e)[0])/2.9,Math.abs(position(e)[2]))))
  const project=([a,,b])=>[96+a*scale,32+b*scale]
  const track=ir.state?.track
  if(track?.rails)for(const side of [-1,1])line([-1,1].map(end=>project([side*track.half,0,end*track.start])),'#7892ae')
  const here=project(position(player))
  if(!trail.length||Math.hypot(trail.at(-1)[0]-x,trail.at(-1)[2]-z)>.05)trail.push([x,0,z])
  if(trail.length>60)trail.shift()
  line(trail.map(project),blue)
  if(nearest)line([here,project(position(nearest))],gold)
  for(const e of objects)point(...project(position(e)),targets.includes(e)?gold:'#8795ad',e===nearest?4:2)
  point(...here,mint,4)
  title.textContent=nearest?(obstacles?'Clearance':'Nearest target')+' · '+distance(nearest).toFixed(1)+' m':'Route map'
  caption.textContent=nearest?nearest.label||nearest.id:'No active targets'
 }
 function series(){
  const entries=history.slice(-8),current=entries.at(-1)
  if(story||!resources.length){
   const actions=entries.filter(e=>e.name!=='tick')
   const points=actions.map((e,i)=>[9+i*24,30+((ir.controls.findIndex(c=>(c.label||c.actionId)===e.name)+1)%3-1)*16])
   line(points,blue)
   points.forEach((p,i)=>point(...p,i===points.length-1?gold:mint,4))
   title.textContent='Decision path · '+s.rt.status
   caption.textContent=actions.slice(-3).map(e=>e.name).join(' → ')||current.name
   if(resources.length)caption.textContent+=' · '+resources.map((r,i)=>(r.label||r.id)+' '+current.values[i]).join(' · ')
   return
  }
  const sorted=resources.map((r,i)=>({label:r.label||r.id,value:current.values[i],i}))
  if(/sort/i.test(system))sorted.sort((a,b)=>b.value-a.value)
  const rows=sorted.slice(0,4),height=64/rows.length
  const max=Math.max(1,...entries.flatMap(e=>e.values.map(Math.abs)))
  ctx.font='bold 11px system-ui';ctx.textBaseline='middle'
  rows.forEach(({label,value,i},j)=>{
   const y=(j+.5)*height
   ctx.fillStyle='#fff';ctx.fillText(label,1,y,68);ctx.fillText(String(value),73,y,36)
   const pts=entries.map((e,k)=>[114+k*73/Math.max(1,entries.length-1),y-e.values[i]/max*height*.4])
   line([[114,y],[187,y]],'#637386')
   line(pts,blue);point(...pts.at(-1),value<0?gold:mint)
  })
  const [a,b,c]=current.values
  const total=current.values.reduce((sum,v)=>sum+v,0)
  let summary='Live values · '+current.name
  if(/show the total/i.test(system))summary='Total · '+total
  if(/completion percentage/i.test(system)&&total>0)summary='Edited · '+Math.round(100*b/total)+'%'
  if(/smaller squares/i.test(system)&&c>0)summary=a+' + '+b+(a+b===c?' = ':' ≠ ')+c
  if(/zero slack/i.test(system))summary=b===0?'Flat triangle · zero slack':'Slack · '+b
  if(/pass each threshold/i.test(system))summary='Included · '+rows.filter(r=>r.value>0).length+' of '+rows.length
  else if(/sort/i.test(system)&&rows.length>1)summary=rows[0].value===rows[1].value?'Tied for first':rows[0].label+' leads by '+(rows[0].value-rows[1].value)
  title.textContent=summary
  caption.textContent=rows.map(({label,value})=>label+' '+value).join(' · ')
 }
 return {record,draw(){
  if(last>=0&&s.time-last<.1)return
  last=s.time;ctx.clearRect(0,0,192,64)
  if(spatial)route();else series()
 }}
}
