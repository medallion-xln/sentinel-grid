import {universityGrid,earned,courseWeek,quizCredits} from './university.js'
import {decodeActor} from './campus-life.js'
import {terrain,campusMap,guidance,paths,index,X,Z,width,origin} from './campus-paths.js'
import {attachWorldEditor} from './world-editor.js'
import * as T from 'three'
import {week,days} from './lessons.js'

// Film coordinates are metres. Celeste's playable rig is 2.77 stage units tall.
const scale=1.6, floor=-3.62
const COURSE_KEY='university_grid_course_v1'
const SAVE_KEY='medallion_celeste_semester_v1'
const THEMES=['The cost of orbit','A stubborn signal','Who gets to fly?','The second run','Design review','A public rehearsal','The proposal']
const TIME_MODES=[
 {id:'morning',label:'☀ Morning',bg:0xbfe2f6,fog:0xdcebf2,sunCol:0xffedd1,sunInt:2.15,sunPos:[15,21,9],hemiSky:0xfff9ee,hemiGnd:0xc8adb2,hemiInt:1.9},
 {id:'afternoon',label:'🌤 Noon',bg:0x9bd2f8,fog:0xcce6f7,sunCol:0xfff7e6,sunInt:2.35,sunPos:[6,29,12],hemiSky:0xf6fbff,hemiGnd:0xb8a69e,hemiInt:2.05},
 {id:'golden',label:'🌇 Golden',bg:0xf2b588,fog:0xf0c7a5,sunCol:0xffb067,sunInt:2.0,sunPos:[-22,10,14],hemiSky:0xffd8b3,hemiGnd:0x8a6573,hemiInt:1.45},
 {id:'night',label:'🌙 Night',bg:0x101d35,fog:0x162642,sunCol:0x9cbcff,sunInt:1.05,sunPos:[-14,20,-12],hemiSky:0x5f7eb8,hemiGnd:0x1d2538,hemiInt:0.85}
]
const WEATHER_MODES=[
 {id:'clear',label:'☁ Clear'},
 {id:'rain',label:'🌧 Rain'},
 {id:'snow',label:'❄ Snow'}
]
const CAMERA_MODES=[
 {id:'follow',label:'🎥 Follow'},
 {id:'isometric',label:'📐 Isometric'},
 {id:'close',label:'🎬 Close'}
]

const inflate=async blob=>new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()


function loadSemester(key=SAVE_KEY){
 try{
  const raw=JSON.parse(localStorage.getItem(key)||'null')
  if(raw&&typeof raw==='object')return {
   completed:Array.isArray(raw.completed)?[...new Set(raw.completed.filter(i=>Number.isInteger(i)&&i>=0&&i<21))]:[],
   classic:raw.classic??Boolean(raw.completed?.length||raw.conversation?.lesson!=null),
   draft:raw.draft,course:raw.course,assessment:raw.assessment??{scores:[],picks:[]},
   position:raw.position,
   destination:raw.destination,
   conversation:raw.conversation,
   answers:raw.answers||{},
   gpa:typeof raw.gpa==='number'?raw.gpa:3.6,
   energy:typeof raw.energy==='number'?raw.energy:100,
   studyCount:Number(raw.studyCount)||0,
   coffeeCount:Number(raw.coffeeCount)||0,
   nightObserved:Boolean(raw.nightObserved),
   graduated:Boolean(raw.graduated),
   timeIdx:Number(raw.timeIdx)||0,
   weatherIdx:Number(raw.weatherIdx)||0,
   cameraIdx:Number(raw.cameraIdx)||0
  }
 }catch{}
 return {assessment:{scores:[],picks:[]},completed:[],gpa:3.6,energy:100,studyCount:0,coffeeCount:0,nightObserved:false,graduated:false,timeIdx:0,weatherIdx:0,cameraIdx:0}
}

function buildStation(kind){
 const g=new T.Group()
 const mat=(c,em=0)=>new T.MeshLambertMaterial({color:c,emissive:em})
 if(kind==='coffee'){
  const base=new T.Mesh(new T.BoxGeometry(1.15,.95,.68),mat(0x6b3e26))
  base.position.y=.48;g.add(base)
  const top=new T.Mesh(new T.BoxGeometry(1.24,.09,.76),mat(0xf5ead6))
  top.position.y=.98;g.add(top)
  const canopy=new T.Mesh(new T.BoxGeometry(1.3,.12,.86),mat(0x168077))
  canopy.position.y=1.88;g.add(canopy)
  for(const sx of [-.52,.52]){
   const pole=new T.Mesh(new T.CylinderGeometry(.035,.035,.95,8),mat(0xd7c7b2))
   pole.position.set(sx,1.42,.26);g.add(pole)
  }
  const cup=new T.Mesh(new T.CylinderGeometry(.09,.07,.19,10),mat(0xffcf57,0x332400))
  cup.position.set(0,1.12,0);g.add(cup)
 }else if(kind==='study'){
  const seat=new T.Mesh(new T.BoxGeometry(1.45,.1,.52),mat(0x9a6439))
  seat.position.y=.46;g.add(seat)
  const back=new T.Mesh(new T.BoxGeometry(1.45,.42,.08),mat(0x8a562f))
  back.position.set(0,.74,-.22);g.add(back)
  for(const sx of [-.58,.58]){
   const leg=new T.Mesh(new T.BoxGeometry(.09,.46,.46),mat(0x203542))
   leg.position.set(sx,.23,0);g.add(leg)
  }
  const book=new T.Mesh(new T.BoxGeometry(.32,.07,.24),mat(0x37b8a8,0x0b2b27))
  book.position.set(.25,.55,.04);book.rotation.y=.35;g.add(book)
 }else{
  const plinth=new T.Mesh(new T.CylinderGeometry(.85,1.02,.32,12),mat(0xe6e0d2))
  plinth.position.y=.16;g.add(plinth)
  const lectern=new T.Mesh(new T.BoxGeometry(.52,1.12,.42),mat(0x163845))
  lectern.position.set(0,.78,0);g.add(lectern)
  const crest=new T.Mesh(new T.OctahedronGeometry(.22),mat(0xffcf57,0x553b00))
  crest.position.set(0,1.62,0);g.add(crest)
  g.userData.crest=crest
 }
 return g
}

export async function university(){
 const response=await fetch(new URL('./university.bin?stairs=2',import.meta.url))
 if(!response.ok)throw Error('Campus download failed. Try again.')
 const bytes=new Uint8Array(await inflate(await response.blob()))
 let cursor=bytes.indexOf(10)+1
 const meta=JSON.parse(new TextDecoder().decode(bytes.subarray(0,cursor)))
 function take(n){cursor+=n;return bytes.slice(cursor-n,cursor)}
 const ground=terrain(bytes.subarray(-10*width**2))
 const nav=paths(take(width*width),ground.base)
 const directions=guidance(nav)
 const scene=new T.Scene(),lens=new T.PerspectiveCamera(54,1,.06,145)
 scene.background=new T.Color(0xbfe2f6);scene.fog=new T.Fog(0xdcebf2,44,122)
 const sun=new T.DirectionalLight(0xffedd1,2.15)
 sun.position.set(15,21,9)
 const hemi=new T.HemisphereLight(0xfff9ee,0xc8adb2,1.9)
 const town=new T.Group()
 town.scale.setScalar(scale);town.position.set(0,floor-.1,-origin*scale)
 scene.add(town,sun,hemi)
 const material=new T.MeshLambertMaterial({vertexColors:true,flatShading:true,side:T.DoubleSide})
 const atmosphere=campusSky(scene)
 const clock=campusFinish(material)
 sun.castShadow=true
 sun.shadow.mapSize.set(1536,1536)
 Object.assign(sun.shadow.camera,{left:-32,right:32,top:32,bottom:-32,near:.25,far:115})
 sun.shadow.camera.updateProjectionMatrix()
 sun.shadow.bias=-.00065
 scene.add(sun.target)
 const tiles=[]
 for(const [n,len] of meta.sizes){
  const data=new Int16Array(take(n*12).buffer),pos=new Float32Array(n*3),finish=new Uint8Array(n),colors=new Uint8Array(n*3)
  for(let i=0;i<n*3;i++){
   const j=i+(i/3|0)*3
   if(i%3===0)finish[i/3]=data[j+3]>>8
   pos[i]=data[j]/250;colors[i]=Math.round((data[j+3]&255)**2/255)
  }
  const g=new T.BufferGeometry()
  g.setAttribute('finishId',new T.BufferAttribute(finish,1))
  g.setAttribute('position',new T.BufferAttribute(pos,3))
  g.setAttribute('color',new T.BufferAttribute(colors,3,true))
  g.setIndex(new T.BufferAttribute(new Uint32Array(take(len*4).buffer),1))
  g.computeBoundingSphere()
  const mesh=new T.Mesh(g,material)
  mesh.receiveShadow=mesh.castShadow=true
  town.add(mesh);tiles.push(mesh)
 }
 // Grounding helper for all props, faculty, and walking students (stairs + plazas).
 const surfaceY=(x,z,refCm=0)=>ground.surfaceCm(x,z,refCm)/100+.055
 const actors=await Promise.all(meta.faculty.map(n=>decodeActor(take(n))))
 const life=await import('./campus-life.js').then(m=>m.campusLife(town,decodeActor,surfaceY)).catch(err=>{
  console.warn('Campus activity unavailable',err)
  return null
 })

 // Weather 3D particle system (Clear / Rain / Snow)
 const weatherCount=420,weatherPos=new Float32Array(weatherCount*3),weatherVel=new Float32Array(weatherCount)
 for(let i=0;i<weatherCount;i++){
  weatherPos[i*3]=(Math.random()-.5)*46
  weatherPos[i*3+1]=Math.random()*22
  weatherPos[i*3+2]=(Math.random()-.5)*46
  weatherVel[i]=.7+Math.random()*.6
 }
 const weatherGeo=new T.BufferGeometry()
 weatherGeo.setAttribute('position',new T.BufferAttribute(weatherPos,3))
 const weatherMat=new T.PointsMaterial({color:0xd8f0ff,size:.16,transparent:true,opacity:.78,depthWrite:false})
 const weatherPoints=new T.Points(weatherGeo,weatherMat)
 weatherPoints.visible=false;weatherPoints.frustumCulled=false
 scene.add(weatherPoints)

 const custom=loadSemester(COURSE_KEY)
 let original=false
 try{original=localStorage.getItem('university_grid_mode')==='classic'}catch{}
 const sem=custom.course&&!original?custom:loadSemester()
 sem.answers??={}
 const saveSem=()=>{try{localStorage.setItem(sem.course?COURSE_KEY:SAVE_KEY,JSON.stringify(sem))
  if(sem.course||sem.classic)localStorage.setItem('university_grid_mode',sem.course?'custom':'classic')
 }catch{
  notify('Progress could not be saved. Keep this tab open and check browser storage.',true)
 }}

 // Build full 21-session curriculum and 10-faculty roster grounded on exact campus surface.
 let serialCourse=0
 const lessons=week.flatMap((day,d)=>day.map((row,s)=>({
  idx:serialCourse++,dayIndex:d,sessionIndex:s,day:days[d],theme:THEMES[d]||days[d],row
 })))
 const roster=[]
 const dots=new T.MeshBasicMaterial({color:0xffc452})
 const ring=new T.RingGeometry(.49,.54,40)
 for(const lesson of lessons){
  const id=lesson.row[3]
  if(roster.some(n=>n.id===id))continue
  const place=meta.places[lesson.row[1]],goal=meta.goals[place]
  const i=nav.closest(goal[0]+1.35,-goal[1]+2,roster),x=X(i),z=Z(i)
  const obj=actors[id-1],halo=new T.Mesh(ring,dots)
  const hCm=ground.surfaceCm(x,z),lvl=hCm/100
  obj.position.set(x,.1+lvl,z);halo.position.set(x,.16+lvl,z);halo.rotation.x=-Math.PI/2
  town.add(obj,halo)
  const sessions=lessons.filter(l=>l.row[3]===id)
  const step=sessions.filter(l=>sem.completed.includes(l.idx)).length
  roster.push({id,i,x,z,levelCm:hCm,obj,halo,place,name:meta.names[id],sessions,step})
 }

 // Place 3 interactive 3D Campus Stations grounded cleanly on reachable plaza surfaces.
 const stationSpecs=[
  {id:'coffee',kind:'coffee',name:'Campus Coffee Cart',place:'Central Quad',hint:[3.2,origin-3.6],radius:.85},
  {id:'study',kind:'study',name:'Study Quad Bench',place:'Academic Lawn',hint:[-4.5,origin-4.8],radius:.85},
  {id:'graduation',kind:'graduation',name:'Graduation Podium',place:'Main Courtyard',hint:[4.5,origin-7.2],radius:.95}
 ]
 const stations=[]
 const stationRingMat=new T.MeshBasicMaterial({color:0x87ffe2,transparent:true,opacity:.85,side:T.DoubleSide})
 for(const sp of stationSpecs){
  const i=nav.closest(sp.hint[0],sp.hint[1],roster.concat(stations))
  const x=X(i),z=Z(i),hCm=ground.surfaceCm(x,z),lvl=hCm/100
  const mesh=buildStation(sp.kind)
  mesh.position.set(x,.08+lvl,z)
  const halo=new T.Mesh(new T.RingGeometry(.68,.75,36),stationRingMat)
  halo.position.set(x,.15+lvl,z);halo.rotation.x=-Math.PI/2
  town.add(mesh,halo)
  stations.push({...sp,i,x,z,levelCm:hCm,obj:mesh,halo})
 }

 // HUD & Dialog
 const hud=document.createElement('div'),dialog=document.createElement('dialog'),toast=document.createElement('div')
 hud.className='campusGuide';dialog.className='campusMeeting';toast.className='campusToast'
 toast.hidden=true
 hud.innerHTML=`
  <button type="button" class="campusDest" aria-label="Choose faculty destination">Medallion University</button>
  <button type="button" class="campusTalk" hidden>Talk · E</button>
  <button type="button" class="campusBell" popovertarget="campusInbox" aria-label="Campus updates and controls" title="Campus updates and controls">
   <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 10a7 7 0 0 1 14 0c0 4 2 5 2 7H3c0-2 2-3 2-7M10 21h4"/></svg>
   <b hidden></b>
  </button>
  <section id="campusInbox" popover="auto" aria-label="Campus updates and controls">
   <header>Campus <button type="button" popovertarget="campusInbox" popovertargetaction="hide" aria-label="Close campus menu">×</button></header>
   <h3>Recent updates</h3>
   <ol aria-live="polite"></ol>
   <h3>Semester &amp; goals</h3>
  <button type="button" class="campusSemester" aria-label="Open Semester Syllabus and Goals">Wk 1/15 · 0/21 Cr · GPA 3.60 · ⚡100%</button>
  <div class="campusBar">
   <button type="button" class="campusChip" data-act="sprint" aria-pressed="false">🏃 Sprint</button>
   <button type="button" class="campusChip" data-act="time">☀ Morning</button>
   <button type="button" class="campusChip" data-act="weather">☁ Clear</button>
   <button type="button" class="campusChip" data-act="camera">🎥 Follow</button>
   <button type="button" class="campusChip" data-act="travel">⚡ Fast Travel</button>
   <button type="button" class="campusChip" data-act="coffee">☕ Coffee</button>
   <button type="button" class="campusChip" data-act="edit" aria-pressed="false">🛠 Edit</button>
  </div>
  <p>← → Turn · ↑ ↓ Move · Mouse to look · Esc to exit</p>
  <div class="campusTools"></div>
  </section>`
 const semesterBtn=hud.querySelector('.campusSemester')
 const guide=hud.querySelector('.campusDest')
 const talk=hud.querySelector('.campusTalk')
 const sprintBtn=hud.querySelector('[data-act="sprint"]')
 const timeBtn=hud.querySelector('[data-act="time"]')
 const weatherBtn=hud.querySelector('[data-act="weather"]')
 const cameraBtn=hud.querySelector('[data-act="camera"]')
 const travelBtn=hud.querySelector('[data-act="travel"]')
 const coffeeBtn=hud.querySelector('[data-act="coffee"]')
 const editBtn=hud.querySelector('[data-act="edit"]')
 hud.hidden=true;document.body.append(hud,dialog,toast)
 const drawMap=campusMap(hud,nav,ground,meta.goals)

 let toastTimer=null,poseTimer=null
 const inbox=hud.querySelector('#campusInbox'),bell=hud.querySelector('.campusBell')
 const badge=bell.querySelector('b'),updates=inbox.querySelector('ol'),tools=inbox.querySelector('.campusTools')
 toast.setAttribute('role','alert')
 let unread=0
 function setUnread(n){
  unread=n
  badge.hidden=!n
  badge.textContent=n||''
  bell.setAttribute('aria-label','Campus updates and controls'+(n?', '+n+' unread':''))
 }
 function collapse(){
  if(inbox.matches(':popover-open'))inbox.hidePopover()
 }
 // Reuse Studio's live buttons so balances and provider state stay in sync.
 inbox.addEventListener('beforetoggle',event=>{
  const dock=document.getElementById('miloXlnCinemaDock')
  if(event.newState==='open'){
   setUnread(0)
   inbox.scrollTop=updates.scrollTop=0
   const row=dock?.querySelector(':scope > div:has(> #miloLlmToggle)')
   if(row)tools.append(row)
  }else{
   if(tools.firstElementChild&&dock)dock.prepend(tools.firstElementChild)
   if(!hud.hidden&&!dialog.open)canvas?.focus({preventScroll:true})
  }
 })
 tools.addEventListener('click',()=>queueMicrotask(collapse))
 function notify(msg,critical=false){
  const item=document.createElement('li')
  item.textContent=msg
  updates.prepend(item)
  if(updates.children.length>30)updates.lastElementChild.remove()
  if(!inbox.matches(':popover-open'))setUnread(Math.min(30,unread+1))
  else updates.scrollTop=0
  if(!critical)return
  collapse()
  const parent=dialog.open?dialog:document.body
  parent.append(toast)
  toast.textContent=msg;toast.hidden=false
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>{toast.hidden=true},6000)
 }
 function triggerPose(name,ms=2400){
  if(!hero)return
  hero.userData.actionPose=name
  clearTimeout(poseTimer)
  poseTimer=setTimeout(()=>{if(hero&&hero.userData.actionPose===name)hero.userData.actionPose=null},ms)
 }

 let level=0,rise=0,trail=[],sprinting=false,pendingTeleport=null
 let target,near,nearStation,canvas,hero,mode

 function quizDue(){
  return !sem.course&&!sem.graduated&&(sem.assessment.result!=null||sem.completed.length>=quizCredits[sem.assessment.scores.length])
 }
 function quizButton(){
  const a=sem.assessment
  line('button',a.result!=null?'Review quiz results':(a.picks.length?'Resume':'Start')+' quiz '+(a.scores.length+1)+' · 5 questions',grid.storyQuiz)
 }
 function creditsCount(){return sem.course?earned(sem.course):sem.completed.length}
 function currentWeek(){return sem.course?courseWeek(sem.course):Math.min(15,1+Math.floor(creditsCount()*14/21))}
 function semesterPhase(){
  const c=creditsCount()
  if(sem.graduated)return 'Graduated with Honors'
  if(quizDue())return 'Quiz due'
  if(c>=21)return 'Ready for Graduation!'
  if(c>=14)return 'Capstone & Field Work'
  if(c>=7)return 'Midterm Review'
  return 'Orientation & Core'
 }
 function refreshSemesterHud(){
  const c=creditsCount(),wk=currentWeek()
  semesterBtn.textContent=`Wk ${wk}/15 · ${c}/21 Cr · GPA ${sem.gpa.toFixed(2)} · ⚡${Math.round(sem.energy)}%`
  const passed=(sem.course??sem.assessment).scores.length
  semesterBtn.textContent+=' · '+passed+'/4 quizzes'
  semesterBtn.dataset.credits=String(c)
  semesterBtn.dataset.gpa=sem.gpa.toFixed(2)
  semesterBtn.dataset.week=String(wk)
 }
 function applyTime(){
  const cfg=TIME_MODES[sem.timeIdx%TIME_MODES.length]
  scene.background.setHex(cfg.bg)
  scene.fog.color.setHex(cfg.fog)
  sun.color.setHex(cfg.sunCol);sun.intensity=cfg.sunInt;sun.position.set(...cfg.sunPos)
  hemi.color.setHex(cfg.hemiSky);hemi.groundColor.setHex(cfg.hemiGnd);hemi.intensity=cfg.hemiInt
  timeBtn.textContent=cfg.label
  if(cfg.id==='night'&&!sem.nightObserved){
   sem.nightObserved=true;saveSem()
   notify('🌙 Goal Complete: Observatory Night Stargazing!')
  }
 }
 function applyWeather(){
  const cfg=WEATHER_MODES[sem.weatherIdx%WEATHER_MODES.length]
  weatherBtn.textContent=cfg.label
  weatherPoints.visible=cfg.id!=='clear'
  weatherMat.color.setHex(cfg.id==='snow'?0xffffff:0xaedbff)
  weatherMat.size=cfg.id==='snow'?.24:.15
 }
 function applyCamera(){
  const cfg=CAMERA_MODES[sem.cameraIdx%CAMERA_MODES.length]
  cameraBtn.textContent=cfg.label
 }
 applyTime();applyWeather();applyCamera();refreshSemesterHud()

 function nextPendingLesson(){return lessons.find(l=>!sem.completed.includes(l.idx))||lessons[0]}
 function select(person){target=person;sem.destination=person.id}
 const initialLesson=nextPendingLesson()
 select([...roster,...stations].find(r=>r.id===sem.destination)||roster.find(r=>r.id===initialLesson.row[3])||roster[0])

 const grid=universityGrid({sem,dialog,line,save:saveSem,refresh:refreshSemesterHud,close,
  faculty:roster.slice(0,4),podium:stations.find(st=>st.id==='graduation'),select,travel:teleportTo,graduate:openGraduation,classicSyllabus:openSyllabus,
  classic(){
   if(sem.course)switchProgram(SAVE_KEY)
   else{sem.classic=true;close()}
  }
 })

 function switchProgram(key){
  const next=loadSemester(key)
  if(key===COURSE_KEY&&!next.course)return grid.intro()
  const pos=next.position
  Object.assign(sem,{course:null,conversation:null,answers:{},destination:null,draft:null,classic:true,position:null},next)
  if(!sem.course)sem.classic=true
  for(const r of roster)r.step=r.sessions.filter(l=>sem.completed.includes(l.idx)).length
  select(sem.course?grid.destination():roster.find(r=>r.id===nextPendingLesson().row[3])||roster[0])
  if(pos&&Number.isFinite(pos.x)&&Number.isFinite(pos.z)&&ground.sample(pos.x/scale,origin+pos.z/scale,pos.level,nav,34)!==null){
   level=rise=pos.level;trail=[];pendingTeleport={x:pos.x,z:pos.z}
  }
  applyTime();applyWeather();applyCamera();refreshSemesterHud();close()
  if(sem.course)grid.syllabus()
 }

 // Save story decisions immediately. Coalesce walking and camera changes.
 let playing=false,dirty=false,lastSave=0
 function flush(){
  if(!playing||!dirty)return
  dirty=false;lastSave=performance.now()
  saveSem()
 }
 function visibility(){if(document.hidden)flush()}
 function resume(){
  playing=true
  try{sessionStorage.setItem('sentinel:campus-playing','1')}catch{}
  window.addEventListener('pagehide',flush)
  document.addEventListener('visibilitychange',visibility)
  const pos=sem.position
  const valid=pos&&[pos.x,pos.z,pos.level,pos.heading,pos.yaw,pos.pitch].every(Number.isFinite)
   &&Math.abs(pos.x/scale)<120&&Math.abs(origin+pos.z/scale)<120
   &&ground.sample(pos.x/scale,origin+pos.z/scale,pos.level,nav,34)!==null
  if(valid)level=rise=pos.level
  const saved=sem.conversation
  if((sem.course&&!saved?.graduation)||(!sem.course&&!sem.classic)){
   grid.restore()
   return valid?pos:null
  }
  if(quizDue()&&(saved?.view==='class'||saved?.view==='result')){
   grid.storyQuiz()
   return valid?pos:null
  }
  const lesson=lessons.find(l=>l.idx===saved?.lesson)
  if(lesson)showLesson(roster.find(r=>r.id===lesson.row[3]),lesson,saved.answer)
  else if(saved?.graduation&&sem.graduated)openGraduation()
  return valid?pos:null
 }
 function checkpoint(x,z,heading,yaw,pitch){
  if(!playing)return
  const prev=sem.position
  if(!prev||prev.x!==x||prev.z!==z||prev.heading!==heading||prev.yaw!==yaw||prev.pitch!==pitch||prev.level!==level){
   sem.position={x,z,level,heading,yaw,pitch}
   dirty=true
  }
  if(performance.now()-lastSave>=1000)flush()
 }
 function leave(){
  grid.cancel()
  if(!playing)return
  flush();playing=false
  window.removeEventListener('pagehide',flush)
  document.removeEventListener('visibilitychange',visibility)
  try{sessionStorage.removeItem('sentinel:campus-playing')}catch{}
 }

 function teleportTo(dest){
  if(!dest)return
  const gx=dest.x,gz=dest.z
  // Pick a reachable cell right beside the target with clear line-of-sight on the same level.
  let spot=null
  for(const rad of [1.35,1.8,2.2]){
   for(let a=0;a<8;a++){
    const ang=a*Math.PI/4,cx=gx+Math.cos(ang)*rad,cz=gz+Math.sin(ang)*rad
    const cand=nav.closest(cx,cz,[]),tx=X(cand),tz=Z(cand)
    const d=Math.hypot(tx-gx,tz-gz)
    if(d<.75||d>2.7)continue
    let los=true
    for(let k=1;k<12;k++)if(!nav.reachable[index(tx+(gx-tx)*k/12,tz+(gz-tz)*k/12)]){los=false;break}
    if(los&&Math.abs(ground.surfaceCm(tx,tz)-(dest.levelCm||0))<=45){spot=cand;break}
   }
   if(spot!==null)break
  }
  if(spot===null)spot=nav.closest(gx+1.1,gz+1.1,[])
  const tx=X(spot),tz=Z(spot)
  const hCm=ground.surfaceCm(tx,tz)
  level=rise=hCm;trail=[]
  pendingTeleport={x:tx*scale,z:(tz-origin)*scale}
  sem.position={...sem.position,...pendingTeleport,level,heading:Math.PI,yaw:0,pitch:0}
  saveSem()
  notify(`⚡ Fast-traveled to ${dest.name} (${dest.place})`)
 }

 function line(tag,text,action,cls=''){
  const el=document.createElement(tag);el.textContent=text
  if(cls)el.className=cls
  if(action){el.type='button';el.onclick=action}
  dialog.append(el)
  return el
 }
 function close(){grid.cancel();dialog.classList.remove('university');mode=null;sem.conversation=null;dialog.close();saveSem();canvas?.focus({preventScroll:true})}
 dialog.oncancel=e=>{
  e.preventDefault()
  if(sem.course?.result!=null)return
  if(!sem.course&&!sem.classic){grid.cancel();grid.intro();return}
  close()
 }

 function openGraduation(){
  if(quizDue())return grid.storyQuiz()
  dialog.replaceChildren();dialog.classList.remove('speaking')
  dialog.classList.remove('university')
  sem.conversation={graduation:true}
  sem.graduated=true;saveSem();refreshSemesterHud()
  triggerPose('celebrate',4000)
  const honors=sem.gpa>=3.85?'Summa Cum Laude':sem.gpa>=3.7?'Magna Cum Laude':'University Honors'
  line('small','MEDALLION UNIVERSITY · COMMENCEMENT')
  line('h2','🎓 Congratulations, Celeste!')
  line('p',`You completed all 21 semester credits in ${sem.course?.profile[0]??'the aerospace program'} with a ${sem.gpa.toFixed(2)} GPA (${honors}).`)
  const stats=document.createElement('div');stats.className='campusMeta'
  stats.innerHTML=`<div class="campusStat"><strong>21/21</strong>Credits</div><div class="campusStat"><strong>${sem.gpa.toFixed(2)}</strong>Final GPA</div><div class="campusStat"><strong>${sem.studyCount}</strong>Studies</div><div class="campusStat"><strong>${sem.coffeeCount}</strong>Espressos</div>`
  dialog.append(stats)
  if(sem.course)line('button','View semester',grid.syllabus)
  else line('button','Start New Semester (Reset Progress)',()=>{
   Object.assign(sem,{conversation:null,answers:{},assessment:{scores:[],picks:[]},completed:[],gpa:3.6,energy:100,studyCount:0,coffeeCount:0,nightObserved:false,graduated:false})
   for(const r of roster)r.step=0
   select(roster[0]);refreshSemesterHud();saveSem();notify('✨ Fresh Semester Started!');close()
  })
  line('button','Keep Exploring Campus',close)
  if(!dialog.open)dialog.showModal()
 }

 function openSyllabus(){
  if(sem.course)return grid.syllabus()
  sem.conversation=null;saveSem()
  dialog.classList.remove('university')
  dialog.replaceChildren();dialog.classList.remove('speaking')
  const c=creditsCount(),wk=currentWeek(),nextL=nextPendingLesson()
  line('small',`MEDALLION UNIVERSITY · ${semesterPhase().toUpperCase()}`)
  line('h2',`Celeste's Semester (Week ${wk}/15)`)
  const stats=document.createElement('div');stats.className='campusMeta'
  stats.innerHTML=`<div class="campusStat"><strong>${c}/21</strong>Credits</div><div class="campusStat"><strong>${sem.gpa.toFixed(2)}</strong>GPA</div><div class="campusStat"><strong>${Math.round(sem.energy)}%</strong>Energy</div><div class="campusStat"><strong>${wk}/15</strong>Week</div>`
  dialog.append(stats)

  line('div','4 quizzes · 5 questions each · Pass with 4/5',null,'campusSection')
  quizCredits.forEach((threshold,i)=>{
   const score=sem.assessment.scores[i]
   line('div','Quiz '+(i+1)+' · '+threshold+' credits · '+(score?score+'/5 passed':c>=threshold?'Available':'Upcoming'),null,'campusGoal'+(score?' done':''))
  })
  if(quizDue())quizButton()
  const goals=[
   {text:`Complete Semester Courses (${c}/21 Credits)`,done:c>=21},
   {text:`Visit Coffee Cart (${sem.coffeeCount}/1 Espresso)`,done:sem.coffeeCount>=1},
   {text:`Study Bench Session (${sem.studyCount}/1 Completed)`,done:sem.studyCount>=1},
   {text:`Experience Observatory Night Mode`,done:sem.nightObserved},
   {text:`Graduate with Honors (21 Credits & Ceremony)`,done:sem.graduated}
  ]
  line('div','Semester Goals & Tasks',null,'campusSection')
  for(const g of goals){
   const row=document.createElement('div');row.className='campusGoal'+(g.done?' done':'')
   row.innerHTML=`<span>${g.done?'✅':'⬜'} ${g.text}</span>`
   dialog.append(row)
  }

  line('div','Next Up in Curriculum',null,'campusSection')
  if(quizDue())line('p','Pass the current quiz to continue.')
  else if(c>=21){
   line('button','🎓 Attend Graduation Ceremony at Main Courtyard',()=>{
    const pod=stations.find(s=>s.id==='graduation')
    if(pod){select(pod);teleportTo(pod)}
    close();openGraduation()
   })
  }else if(nextL){
   const prof=roster.find(r=>r.id===nextL.row[3])
   line('button',`Guide & Fast-Travel: ${nextL.row[5]} (${prof.name} · ${nextL.day})`,()=>{
    select(prof);teleportTo(prof);close()
   })
  }

  line('div','Quick Campus Stations',null,'campusSection')
  for(const st of stations){
   line('button',`⚡ ${st.name} · ${st.place}`,()=>{select(st);teleportTo(st);close()})
  }

  if(loadSemester(COURSE_KEY).course)line('button','Resume University Grid course',()=>switchProgram(COURSE_KEY))
  else line('button','University Grid · Choose a new subject',grid.intro)
  const actions=document.createElement('div');actions.className='campusActions'
  const resetBtn=document.createElement('button');resetBtn.type='button';resetBtn.textContent='Reset Semester'
  resetBtn.onclick=()=>{
   Object.assign(sem,{conversation:null,answers:{},assessment:{scores:[],picks:[]},completed:[],gpa:3.6,energy:100,studyCount:0,coffeeCount:0,nightObserved:false,graduated:false})
   for(const r of roster)r.step=0
   select(roster[0]);refreshSemesterHud();saveSem();notify('✨ Semester reset to Week 1');close()
  }
  const closeBtn=document.createElement('button');closeBtn.type='button';closeBtn.textContent='Back to Campus'
  closeBtn.onclick=close
  actions.append(resetBtn,closeBtn);dialog.append(actions)
  if(!dialog.open)dialog.showModal()
 }
 semesterBtn.onclick=()=>{collapse();openSyllabus()}

 guide.onclick=()=>{
  if(sem.course)return grid.syllabus()
  dialog.replaceChildren()
  dialog.classList.remove('speaking');line('small','MEDALLION UNIVERSITY · FACULTY & FAST TRAVEL')
  line('h2','Campus Directory')
  for(const n of roster){
   const done=n.sessions.filter(s=>sem.completed.includes(s.idx)).length
   line('button',`${done>=n.sessions.length?'✅ ':''}${n.name} · ${n.place} · ${done}/${n.sessions.length}`,()=>{select(n);close()})
  }
  line('button','⚡ Fast-Travel to Current Target ('+target.name+')',()=>{teleportTo(target);close()})
  line('button','Back to campus',close);dialog.showModal()
 }

 function drinkCoffee(){
  sem.energy=100;sem.coffeeCount++;saveSem();refreshSemesterHud()
  triggerPose('coffee',2200)
  notify('☕ Espresso boost! Energy restored to 100%')
 }

 function interactStation(st){
  if(st.id==='coffee'){drinkCoffee();return}
  if(st.id==='study'){
   if(sem.course){sem.studyCount++;saveSem();grid.syllabus();return}
   sem.studyCount++;sem.gpa=Math.min(4.0,sem.gpa+.08);sem.energy=Math.max(15,sem.energy-10)
   saveSem();refreshSemesterHud();triggerPose('study',2600)
   notify(`📚 Study session complete! GPA boosted to ${sem.gpa.toFixed(2)}`)
   return
  }
  if(st.id==='graduation'){
   if(creditsCount()>=21)openGraduation()
   else notify(`🎓 Complete ${21-creditsCount()} more courses to unlock Graduation!`)
  }
 }

 let refuge={x:0,z:0,level:0},recovery=0,grace=0,message=''
 function trafficStep(u,v,altitude,dt){
  recovery=Math.max(0,recovery-dt)
  grace=Math.max(0,grace-dt)
  const x=u/scale,z=origin+v/scale
  const contact=life?.impact(x,altitude/scale+.055,z)
  if(!life||mode||dialog.open)return
  if(contact&&!grace){
   recovery=1.6;grace=4
   const loss=Math.min(15,Math.max(0,sem.energy-10))
   sem.energy-=loss
   message=loss?'Hit by car · −'+Math.round(loss)+' energy':'Hit by car · Recovering'
   notify(message);refreshSemesterHud()
   level=rise=refuge.level;trail=[]
   return refuge
  }
  if(!recovery&&(u!==refuge.x||v!==refuge.z)&&Math.abs(altitude/scale-level/100)<.16&&life.offRoad(x,z))
   refuge={x:u,z:v,level}
 }
 function meet(){
  if(recovery)return
  if(dialog.open)return
  if(!near&&nearStation){interactStation(nearStation);return}
  if(!near)return
  if(sem.course)return grid.visit(near)
  if(quizDue())return grid.storyQuiz()
  const n=near
  const pending=n.sessions.find(s=>!sem.completed.includes(s.idx))
  showLesson(n,pending||n.sessions[n.step%n.sessions.length])
  saveSem()
 }
 function showLesson(n,session,answer){
  const r=session.row
  mode='listen'
  sem.conversation={lesson:session.idx}
  const heading=()=>{
   dialog.replaceChildren();line('small',`${n.name} · ${session.day} (${session.theme}) · ${n.place}`)
   line('h2',r[5])
  }
  dialog.classList.add('speaking');heading();line('p',r[6])
  function reply(k,restoring=false){
   sem.conversation.answer=k
   mode='reply';heading();line('p',r[9+k])
   const wasNew=!sem.completed.includes(session.idx)
   if(wasNew&&!restoring){
    sem.answers[session.idx]=k
    sem.completed.push(session.idx)
    sem.gpa=Math.min(4.0,sem.gpa+(k===0?.04:.03))
    sem.energy=Math.max(10,sem.energy-8)
    n.step=n.sessions.filter(s=>sem.completed.includes(s.idx)).length
    saveSem();refreshSemesterHud()
    triggerPose('celebrate',2400)
    const c=creditsCount()
    if(quizDue())notify('Quiz ready · Five questions')
    else if(c===7)notify('🎉 Midterm Milestone Reached! (7/21 Credits)')
    else if(c===14)notify('🚀 Capstone Phase Unlocked! (14/21 Credits)')
    else if(c===21)notify('🎓 All 21 Credits Earned! Head to Graduation Podium!')
    else notify(`✅ Completed ${r[5]} · ${c}/21 Credits · GPA ${sem.gpa.toFixed(2)}`)
   }else if(!restoring){
    n.step=Math.min(n.sessions.length,n.step+1)
    saveSem()
   }
   const nextL=lessons.find(l=>!sem.completed.includes(l.idx))
   const nextProf=nextL?roster.find(m=>m.id===nextL.row[3]):null
   if(quizDue())quizButton()
   else if(creditsCount()>=21){
    line('button','🎓 Attend Graduation Ceremony',()=>{close();openGraduation()})
   }else if(nextProf){
    line('button',`Guide me to ${nextProf.name} (${nextL.row[5]})`,()=>{select(nextProf);close()})
    line('button',`⚡ Fast-Travel to ${nextProf.name}`,()=>{select(nextProf);teleportTo(nextProf);close()})
   }
   line('button','Keep exploring',close)
  }
  if((answer===0||answer===1)&&sem.completed.includes(session.idx))reply(answer,true)
  else{
   for(const k of [0,1])line('button',r[7+k],()=>reply(k))
   line('button','Leave conversation',close)
  }
  if(!dialog.open)dialog.showModal()
 }
 talk.onclick=meet

 sprintBtn.onclick=()=>{
  sprinting=!sprinting
  sprintBtn.setAttribute('aria-pressed',String(sprinting))
  notify(sprinting?'🏃 Sprint ON (5× speed)':'🚶 Walking pace')
 }
 timeBtn.onclick=()=>{sem.timeIdx=(sem.timeIdx+1)%TIME_MODES.length;applyTime();saveSem()}
 weatherBtn.onclick=()=>{sem.weatherIdx=(sem.weatherIdx+1)%WEATHER_MODES.length;applyWeather();saveSem()}
 cameraBtn.onclick=()=>{sem.cameraIdx=(sem.cameraIdx+1)%CAMERA_MODES.length;applyCamera();saveSem()}
 travelBtn.onclick=()=>teleportTo(target)
 coffeeBtn.onclick=drinkCoffee

 const editor=attachWorldEditor({
  scene,parent:town,getCamera:()=>lens,getCanvas:()=>canvas,floor:floor-.1,worldKey:'celeste_campus',
  worldToLocal:(pt)=>{const cx=pt.x/scale,cz=origin+pt.z/scale;return {x:cx,y:ground.surfaceCm(cx,cz)/100+.08,z:cz}},
  onChange:(items,placed)=>{if(placed)showToast(`🛠 Placed ${placed.kind} on campus (${items.length} props)`)}
 })
 editBtn.onclick=()=>{
  const on=editor.toggle()
  editBtn.setAttribute('aria-pressed',String(on))
  showToast(on?'🛠 Campus Edit Mode ON · Click ground to place props':'✓ Campus Edit Mode OFF')
 }

 const shade=new T.Mesh(new T.CircleGeometry(.47,32),new T.MeshBasicMaterial({color:0x422314,transparent:true,opacity:.24,depthWrite:false}))
 shade.rotation.x=-Math.PI/2;town.add(shade)
 const marker=new T.Mesh(new T.OctahedronGeometry(.145),dots)
 town.add(marker)

 function update(x,z,yaw,t){
  shade.position.set(x,.135+level/100,z);near=null;nearStation=null
  let best=3
  for(const n of roster){
   const d=Math.hypot(n.x-x,n.z-z)
   n.obj.visible=n.halo.visible=d<36
   if(d>=36)continue
   n.obj.rotation.y=Math.atan2(x-n.x,z-n.z)
   const j=n.obj.joints
   const breath=Math.sin(t*2.3+n.id)
   j.Pelvis.rotation.z=.028*Math.sin(t*1.24+n.id)
   j.Chest.rotation.z=-1.4*j.Pelvis.rotation.z
   j.Chest.rotation.y=.061*Math.sin(t*1.24+n.id)
   j.Head.rotation.y=-j.Chest.rotation.y+.045*breath
   j.Arm1.rotation.x=-.09+.046*breath
   j.Fore1.rotation.x=-.24+.072*breath
   j.Head.rotation.x=.05*Math.sin(t*2+n.id)
   j.Chest.rotation.x=.018*Math.sin(t*3)
   const speaking=d<3&&mode!=='reply'
   j['Arm-1'].rotation.x=speaking?-.58+.17*Math.sin(t*4):-.1
   j['Fore-1'].rotation.x=speaking?-.9:-.18
   if(d<best&&Math.abs(n.obj.position.y-.1-level/100)<1.2){
    const dx=n.x-x,dz=n.z-z
    let visible=true
    for(let k=1;k<12;k++)if(!nav.reachable[index(x+dx*k/12,z+dz*k/12)])visible=false
    if(visible){best=d;near=n}
   }
  }
  for(const st of stations){
   const d=Math.hypot(st.x-x,st.z-z)
   st.obj.visible=st.halo.visible=d<42
   if(st.obj.userData.crest){
    st.obj.userData.crest.rotation.y=t*1.6
    st.obj.userData.crest.position.y=1.62+.08*Math.sin(t*2.8)
   }
   if(d<2.8&&Math.abs(st.obj.position.y-.08-level/100)<1.2)nearStation=st
  }
  const contact=hero.userData
  if(near){
   const direction=Math.atan2(near.x-x,near.z-z)
   const diff=direction-hero.rotation.y-(contact.forwardYaw||0)
   const angle=Math.atan2(Math.sin(diff),Math.cos(diff))
   if(mode)hero.rotation.y+=angle*.22
   const cue=near.sessions[near.step%near.sessions.length].row[4]
   contact.contact={mode:mode||'near',angle,cue}
  }else delete contact.contact
  marker.visible=!mode
  marker.position.set(target.x,target.obj.position.y+2.16+.08*Math.sin(3*t),target.z)
  marker.rotation.y=t
  const cell=index(x,z)
  if(level<=90)trail=[]
  else if(trail[0]!==cell){
   const at=trail.indexOf(cell)
   if(at>=0)trail.splice(0,at)
   else trail.unshift(cell)
  }
  const anchor=trail.at(-1)??cell
  const path=trail.concat(directions(target,X(anchor),Z(anchor)))
  drawMap(x,z,yaw,target,path)
  const i=path[Math.min(9,path.length-1)]
  const angle=Math.atan2(X(i)-x,z-Z(i))+yaw
  const arrow='↑↗→↘↓↙←↖'[(Math.round(angle*4/Math.PI)+8)%8]
  const label=recovery?message:near===target?near.name+' · '+near.place:arrow+'  '+target.name+' · '+target.place+' · '+Math.round((path.length-1)/4)+' m'
  if(guide.textContent!==label)guide.textContent=label
  const interact=near||nearStation
  talk.hidden=!!recovery||!interact
  if(near&&talk.dataset.person!==near.name+target.id){
   talk.dataset.person=near.name+target.id
   talk.textContent=sem.course?(near===grid.destination()?'Class · E':'Syllabus · E'):near===target?'Talk · E':'Talk to '+near.name+' · E'
  }else if(!near&&nearStation&&talk.dataset.person!==nearStation.id){
   talk.dataset.person=nearStation.id
   talk.textContent=nearStation.id==='coffee'?'☕ Get Coffee · E':nearStation.id==='study'?'📚 Study Here · E':'🎓 Graduate · E'
  }
 }

 function clear(u,v,curH=0,fromU=u,fromV=v){
  const x=u/scale,z=origin+v/scale
  const refCm=Math.max(level,(curH||0)*100/scale)
  const h=ground.sample(x,z,refCm,nav,34)
  if(h===null)return false
  if(roster.some(n=>Math.abs(h/100+.1-n.obj.position.y)<1&&Math.hypot(n.x-x,n.z-z)<.62))return false
  if(stations.some(s=>Math.abs(h/100+.08-s.obj.position.y)<1&&Math.hypot(s.x-x,s.z-z)<s.radius))return false
  if(life?.blocks(x,Math.max(h/100,curH/scale)+.055,z,fromU/scale,origin+fromV/scale))return false
  if(editor.isBlocked(x,z,Math.max(0,(curH||0)/scale)))return false
  level=h
  return true
 }
 function elevation(u,v,curH=0){
  const x=u/scale,z=origin+v/scale
  const h=ground.sample(x,z,level,nav,34)
  if(h!==null)level=h
  const propLift=editor.elevationAt(x,z,Math.max(0,(curH||0)/scale))*scale
  return level*scale/100+propLift
 }
 function footPlacement(u,v,dt,body,leg,heading){
  const x=u/scale,z=origin+v/scale
  rise+=(level-rise)*(1-Math.exp(-dt*19))
  for(const k of [-1,1]){
   const foot=body.gait?.[k]
   if(!foot)continue
   let h=level
   for(let j=1;j<=5;j++){
    const d=foot.forward*leg*j/(5*scale)
    h=ground.sample(x+d*Math.sin(heading),z+d*Math.cos(heading),h,nav,34)??h
   }
   foot.ground=(h-rise)*scale/(100*leg)
  }
  return 0
 }

 let lastFrameT=0
 return {
  resume,checkpoint,scene,lens,source:'Medallion University',trafficStep,get recovery(){return recovery},barriers:[],clear,elevation,footPlacement,meet,
  get conversing(){return !!mode},
  get sprinting(){return sprinting},
  get pendingTeleport(){return pendingTeleport},
  set pendingTeleport(v){pendingTeleport=v},
  attach(model){hero=model;scene.add(model)},
  hide(){recovery=grace=0;refuge={x:0,z:0,level:0};leave();collapse();level=rise=0;trail=[];hud.hidden=true;toast.hidden=true;editor.setActive(false);editBtn.setAttribute('aria-pressed','false');mode=null;delete hero?.userData?.contact;if(dialog.open)dialog.close()},
  render(renderer,camera,t,follow){
   const dt=lastFrameT?Math.min(.08,Math.max(0,t-lastFrameT)):.016
   lastFrameT=t
   canvas=renderer.domElement
   if(!follow||dialog.open)collapse()
   hud.hidden=!follow||dialog.open
   lens.fov=54+(follow&&!mode&&!dialog.open?10*(hero?.userData.sprintView||0):0)
   lens.aspect=canvas.width/canvas.height;lens.updateProjectionMatrix()

   const x=hero?.position.x||0,z=hero?.position.z||0
   life?.tick(t,x/scale,origin+z/scale)

   // Update 3D Weather particles around Celeste
   if(weatherPoints.visible){
    const wMode=WEATHER_MODES[sem.weatherIdx%WEATHER_MODES.length].id
    const fallSpeed=wMode==='snow'?2.4:14.5
    const posAttr=weatherGeo.attributes.position
    for(let i=0;i<weatherCount;i++){
     let py=posAttr.getY(i)-fallSpeed*weatherVel[i]*dt
     let px=posAttr.getX(i)+(wMode==='snow'?Math.sin(t*1.5+i)*.5*dt:0)
     if(py<floor-.5){
      py=floor+18+Math.random()*5
      px=x+(Math.random()-.5)*44
      posAttr.setZ(i,z+(Math.random()-.5)*44)
     }
     posAttr.setX(i,px);posAttr.setY(i,py)
    }
    posAttr.needsUpdate=true
   }

   if(follow){
    const yaw=Math.atan2(camera.position.x,camera.position.z)
    update(x/scale,origin+z/scale,yaw,t)
    const eyeFloor=floor+rise*scale/100
    const look=new T.Vector3(x,eyeFloor+1.6,z)
    const camMode=CAMERA_MODES[sem.cameraIdx%CAMERA_MODES.length].id
    if(camMode==='isometric'){
     lens.position.set(x+13.5,eyeFloor+13.5,z+13.5)
     lens.lookAt(look)
    }else{
     let fraction=camMode==='close'?.58:1
     for(let f=.06;f<=fraction;f+=.04){
      if(!nav.reachable[index((x+camera.position.x*f)/scale,origin+(z+camera.position.z*f)/scale)]){fraction=Math.max(.23,f-.05);break}
     }
     lens.position.copy(look).addScaledVector(camera.position,fraction)
     lens.position.y=Math.max(eyeFloor+1.1,lens.position.y)
     lens.lookAt(look)
    }
    if(mode&&near){
     const dx=near.x*scale-x,dz=(near.z-origin)*scale-z
     const length=Math.hypot(dx,dz)||1
     const frame=new T.Vector3(x+dx*.48,eyeFloor+2.22,z+dz*.48)
     const side=new T.Vector3(-dz/length,.08,dx/length)
     const dist=Math.max(2.85,length*1.1/Math.min(1,lens.aspect))
     const eye=frame.clone().addScaledVector(side,dist)
     if(!nav.reachable[index(eye.x/scale,origin+eye.z/scale)]){side.x*=-1;side.z*=-1}
     lens.position.copy(frame).addScaledVector(side,dist)
     // Favour Celeste's three-quarter view when she gives her answer.
     if(mode==='reply')lens.position.addScaledVector(new T.Vector3(dx,0,dz),.82/length)
     lens.lookAt(frame)
    }
   }else{lens.position.set(0,1,10);lens.lookAt(0,0,0)}
   for(const tile of tiles){
    const b=tile.geometry.boundingSphere
    tile.visible=Math.hypot(b.center.x-x/scale,b.center.z-origin-z/scale)<58+b.radius
   }
   clock.value=t
   const shadows=renderer.shadowMap
   const enabled=shadows.enabled,auto=shadows.autoUpdate,dirty=shadows.needsUpdate
   shadows.enabled=true;shadows.autoUpdate=false
   const sx=Math.round(x/12)*12,sz=Math.round(z/12)*12
   if(!sun.shadow.map||sun.target.position.x!==sx||sun.target.position.z!==sz||sun.userData.time!==sem.timeIdx){
    sun.target.position.set(sx,0,sz)
    sun.position.fromArray(TIME_MODES[sem.timeIdx%TIME_MODES.length].sunPos).setLength(61).add(sun.target.position)
    sun.userData.time=sem.timeIdx;shadows.needsUpdate=true
   }
   atmosphere.update(lens,t,sun,sem.timeIdx%TIME_MODES.length,sem.weatherIdx%WEATHER_MODES.length)
   try{renderer.render(scene,lens)}finally{
    shadows.enabled=enabled;shadows.autoUpdate=auto;shadows.needsUpdate=dirty
   }
  },
  dispose(){
   leave();collapse()
   clearTimeout(toastTimer);clearTimeout(poseTimer)
   editor.dispose()
   atmosphere.dispose();sun.shadow.dispose();life?.dispose()
   hud.remove();dialog.remove();toast.remove()
   weatherGeo.dispose();weatherMat.dispose()
   for(const o of actors)o.skeleton.dispose()
   town.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.dispose()}})
  }
 }
}
// The film export batches entire blocks. Keep one draw per tile and
// recover the original surface type from the packed vertex colour.
function campusFinish(material){
 const clock={value:0}
 material.onBeforeCompile=shader=>{
  shader.uniforms.campusTime=clock
  const common='varying vec3 vSite; varying float vFinish; uniform float campusTime;\n'
  shader.vertexShader=common+'attribute float finishId;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
    #include <begin_vertex>
    vSite=position;vFinish=finishId;
    if(finishId==8.) transformed.x+=.034*sin(campusTime*1.6+position.z*.83+position.y)*smoothstep(.3,3.,position.y);
  `)
  shader.fragmentShader=common+`
    float grain(vec2 p){
     vec3 q=fract(p.xyx*.1031);
     q+=dot(q,q.yzx+33.33);
     return fract((q.x+q.y)*q.z);
    }
    float noiseAt(vec2 p){
     vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
     return mix(mix(grain(i),grain(i+vec2(1,0)),f.x),mix(grain(i+vec2(0,1)),grain(i+1.),f.x),f.y);
    }
  `+shader.fragmentShader.replace('#include <color_fragment>',`
    #include <color_fragment>
    vec3 face=abs(normalize(cross(dFdx(vSite),dFdy(vSite))));
    vec2 uvSite=face.y>.65?vSite.xz:vec2(face.x>face.z?vSite.z:vSite.x,vSite.y);
    float detail=1.-smoothstep(12.,46.,length(vViewPosition));
    float grit=noiseAt(uvSite*78.);
    float siteTone=noiseAt(uvSite*1.8);
    if(vFinish==1.||vFinish==2.||vFinish==4.){
     vec2 unit=uvSite/(vFinish==1.?vec2(.34,.115):vFinish==2.?vec2(.48,.25):vec2(1.1,.52));
     unit.x+=.5*mod(floor(unit.y),2.);
     vec2 edge=abs(fract(unit)-.5);
     vec2 seam=smoothstep(vec2(.455),vec2(.5),edge);
     float joint=max(seam.x,seam.y)*detail;
     diffuseColor.rgb*=.78+.26*grain(floor(unit))+.16*(grit-.5)+.12*(siteTone-.5);
     if(vFinish==1.)diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.47,.32,.23),joint*.56);
     else diffuseColor.rgb*=1.-joint*(vFinish==2.?.45:.17);
    }else if(vFinish==3.){
     diffuseColor.rgb=mix(vec3(.065,.18,.033),vec3(.34,.48,.072),.58*siteTone+.42*noiseAt(uvSite*.39));
     diffuseColor.rgb*=.68+.45*grit+.26*noiseAt(uvSite*17.);
    }else if(vFinish==5.){
     diffuseColor.rgb=mix(vec3(.028,.057,.085),vec3(.25,.46,.62),smoothstep(.1,.87,fract(vSite.y/4.5))*.74+.16*siteTone);
    }else if(vFinish==6.)diffuseColor.rgb*=.75+.35*noiseAt(uvSite*vec2(6.,96.))+.12*grit;
    else if(vFinish==7.)diffuseColor.rgb*=.74+.54*noiseAt(uvSite*vec2(2.,16.)+campusTime*.85);
    else if(vFinish==8.)diffuseColor.rgb*=.66+.4*siteTone+.26*grit;
    else if(vFinish==9.)diffuseColor.rgb+=vec3(.71,.39,.09);
  `)
 }
 return clock
}

// A camera-centred sky dome keeps the horizon fixed as the player moves.
function campusSky(scene){
 const uniforms={
  zenith:{value:new T.Color()},haze:{value:new T.Color()},sunDir:{value:new T.Vector3()},
  time:{value:0},storm:{value:0},night:{value:0},gold:{value:0}
 }
 const sky=new T.Mesh(new T.SphereGeometry(100,32,18),new T.ShaderMaterial({
  side:T.BackSide,depthWrite:false,fog:false,toneMapped:false,uniforms,
  vertexShader:`varying vec3 ray;
   void main(){ray=position;vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position=p.xyww;}`,
  fragmentShader:`
   varying vec3 ray;
   uniform vec3 zenith,haze,sunDir;
   uniform float time,storm,night,gold;
   float hash(vec2 p){
    vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
   }
   float noise(vec2 p){
    vec2 i=floor(p),u=fract(p);u=u*u*(3.-2.*u);
    return mix(mix(hash(i),hash(i+vec2(1.,0.)),u.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),u.x),u.y);
   }
   float clouds(vec2 p){
    float sum=0.,amp=.54;
    for(int i=0;i<5;i++){
     sum+=amp*noise(p);
     p=mat2(1.61,1.23,-1.23,1.61)*p+13.5;amp*=.49;
    }
    return sum;
   }
   void main(){
    vec3 d=normalize(ray);
    float h=max(0.,d.y);
    float sun=max(0.,dot(d,sunDir));
    vec3 sky=mix(haze,zenith,1.-exp(-4.2*h));
    vec3 light=mix(vec3(1.,.84,.59),vec3(1.,.41,.13),gold);
    light=mix(light,vec3(.62,.78,1.),night);
    sky+=light*(1.-storm*.8)*(.26*pow(sun,7.)+.62*pow(sun,120.)+1.6*smoothstep(.99945,.9998,sun));
    if(h>.002){
     vec2 p=d.xz/(h+.09);
     if(night>.5){
      vec2 cell=p*140.;
      sky+=smoothstep(.995,1.,hash(floor(cell)))*(1.-smoothstep(.025,.19,length(fract(cell)-.5)))*smoothstep(.06,.45,h);
     }
     float n=clouds(p*1.24+vec2(time*.008,0.));
     float cover=smoothstep(.50-.21*storm,.68-.20*storm,n)*smoothstep(.01,.125,h);
     vec3 cloud=mix(vec3(.53,.65,.79),vec3(1.,.986,.963),smoothstep(.48,.78,n));
     cloud=mix(cloud,vec3(.98,.56,.38),gold*.67);
     cloud=mix(cloud,vec3(.038,.055,.11),night);
     sky=mix(sky,cloud*(1.-storm*.51),cover*.94);
    }
    gl_FragColor=vec4(sky,1.);
    #include <colorspace_fragment>
   }`
 }))
 sky.name='Campus atmosphere';sky.frustumCulled=false;sky.renderOrder=999
 scene.add(sky)
 const zenith=[0x4389ce,0x2163b2,0x65609b,0x050b24],overcast=new T.Color(0x677c93)
 return {
  update(camera,t,sun,period=0,weather=0){
   sky.position.copy(camera.position)
   uniforms.time.value=t
   uniforms.sunDir.value.copy(sun.position).sub(sun.target.position).normalize()
   uniforms.haze.value.copy(scene.fog.color)
   uniforms.zenith.value.setHex(zenith[period]).lerp(overcast,weather&&period!==3?.73:0)
   uniforms.storm.value=weather===1?1:weather===2?.65:0
   uniforms.night.value=Number(period===3);uniforms.gold.value=Number(period===2)
  },
  dispose(){sky.geometry.dispose();sky.material.dispose()}
 }
}
