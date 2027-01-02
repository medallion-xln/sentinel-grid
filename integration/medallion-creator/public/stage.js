import {advanceGait} from './cinema-profile.js'
import {miloGeometry} from './sculpt-plan.js'
import {spring} from './physics.js'
import {register} from './refine.js'
import * as T from 'three'

// All geometry, facial expressions and lighting are generated here.
export function createStage(host){
 const renderer=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'})
 renderer.setPixelRatio(Math.min(2,devicePixelRatio))
 const scene=new T.Scene(),camera=new T.OrthographicCamera(-4,4,4,-4,.1,70)
 camera.position.set(0,0,16);camera.lookAt(0,0,0)
 const canvas=renderer.domElement
 host.append(canvas)
 const mats=new Map()
 function material(color){
  if(typeof color!=='string')return color
  if(!mats.has(color))mats.set(color,new T.MeshStandardMaterial({color,roughness:.38,metalness:.045}))
  return mats.get(color)
 }
 const flat=color=>new T.MeshBasicMaterial({color})
 function at(parent,obj,x=0,y=0,z=0){parent.add(obj);obj.position.set(x,y,z);return obj}
 const group=(p,...xyz)=>at(p,new T.Group(),...xyz)
 const shape=(p,g,c,...xyz)=>at(p,new T.Mesh(g,material(c)),...xyz)
 const sphere=new T.SphereGeometry(1,40,28)
 function ball(p,w,h,d,c,...xyz){const m=shape(p,sphere,c,...xyz);m.scale.set(w,h,d);return m}
 function stroke(p,coords,r,c){return shape(p,new T.TubeGeometry(new T.CatmullRomCurve3(coords.map(a=>new T.Vector3(...a))),28,r,10),c)}
 const white='#edf6ff',navy='#132841',steel='#506889',gold='#ffbc49',ice=flat('#91ffff'),blue=flat('#29cdeb')
 scene.add(new T.HemisphereLight(0xffffff,0x86b6ed,1.65))
 at(scene,new T.DirectionalLight(0xfff5df,1.95),-4,7,6)
 at(scene,new T.DirectionalLight(0x66eeff,3),5,2,-4)
 const light=at(scene,new T.PointLight(0x52faff,12),-4,-2,2)
 const map=document.createElement('canvas')
 map.width=map.height=128
 const ctx=map.getContext('2d'),grad=ctx.createRadialGradient(64,64,0,64,64,64)
 for(const [t,a] of [[0,1],[.22,.45],[.6,.11],[1,0]])grad.addColorStop(t,'rgba(255,255,255,'+a+')')
 ctx.fillStyle=grad;ctx.fillRect(0,0,128,128)
 const texture=new T.CanvasTexture(map)
 function glow(p,x,y,z,w,h,color='#38edff',opacity=.64){
  const sprite=at(p,new T.Sprite(new T.SpriteMaterial({map:texture,color,opacity,depthWrite:false})),x,y,z)
  sprite.scale.set(w,h,1);return sprite
 }
 function link(p,a,b,r,c){
  const start=new T.Vector3(...a),end=new T.Vector3(...b),dir=end.clone().sub(start)
  const rod=shape(p,new T.CylinderGeometry(r,r,dir.length(),20),c,...start.lerp(end,.5).toArray())
  rod.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),dir.normalize())
 }
 // Rounded shells with matching surface coordinates for the visor and trim.
 function shell(p,x,y,z,w,h,d,k,c){
  const geo=new T.SphereGeometry(1,72,48),{position,normal}=geo.attributes
  const power=(v,e)=>Math.sign(v)*Math.abs(v)**e
  for(let i=0;i<position.count;i++){
   const v=new T.Vector3().fromBufferAttribute(position,i)
   const n=v.clone()
   for(const axis of ['x','y','z']){
    n[axis]=power(v[axis],2-k)
    v[axis]=power(v[axis],k)
   }
   position.setXYZ(i,...v.toArray());normal.setXYZ(i,...n.normalize().toArray())
  }
  shape(p,geo,c,x,y,z).scale.set(w,h,d)
  return (u,v)=>z+d*Math.max(0,1-Math.abs((u-x)/w)**(2/k)-Math.abs((v-y)/h)**(2/k))**(k/2)
 }
 const bot=group(scene),head=group(bot,0,2.03,0),body=group(bot),arms=[],eyes=[],jets=[]
 // Studio strip lights reflected in the lacquer, lenses and brushed metal.
 const studioMap=document.createElement('canvas')
 studioMap.width=512;studioMap.height=256
 const lights=studioMap.getContext('2d'),sky=lights.createLinearGradient(0,0,0,256)
 for(const [y,color] of [[0,'#d2ebff'],[.28,'#425a7b'],[.5,'#081435'],[.7,'#2d5e89'],[1,'#091326']])sky.addColorStop(y,color)
 lights.fillStyle=sky;lights.fillRect(0,0,512,256)
 for(const [x,y,w,h,c] of [[65,44,85,29,'#ffffff'],[65,78,85,4,'#a8dcff'],[225,80,14,95,'#8bdcff'],[314,34,145,20,'#ffffff'],[464,66,12,72,'#ffe7d1']]){
  lights.fillStyle=c;lights.fillRect(x,y,w,h)
 }
 const env=new T.CanvasTexture(studioMap)
 env.colorSpace=T.SRGBColorSpace;env.mapping=T.EquirectangularReflectionMapping
 const finishes=new Map()
 function finish(color,metalness,roughness,clearcoat){
  const m=new T.MeshPhysicalMaterial({color,metalness,roughness,clearcoat,clearcoatRoughness:.16,envMap:env,envMapIntensity:.86})
  finishes.set(color,m);return m
 }
 const pearl=finish(white,.22,.29,.52),alloy=finish(steel,.69,.28,.24)
 finish(gold,.72,.26,.34);finish(navy,.48,.32,.32)
 const visor=finish('#071731',.38,.16,.64)
 const details=[],lenses=[],fingers=[]
 const detail=p=>{const g=group(p);details.push(g);return g}
 const faceTrim=detail(head),chest=detail(body)
 function bezel(parent,x,y,z,r,width,color){
  return shape(parent,new T.TorusGeometry(r,width,10,64),color,x,y,z)
 }
 const armor=shell(head,0,0,0,3,2.65,2.14,.88,white)
 shell(head,0,-.51,1.13,2.62,1.71,1.33,.71,steel)
 shell(head,0,-.51,1.21,2.56,1.65,1.33,.71,navy)
 const glass=shell(head,0,-.51,1.31,2.46,1.54,1.28,.71,visor)
 function expression(x,y,path){
  const g=group(head,x,y,glass(x,y)+.045)
  g.rotation.y=x*.086
  shape(g,new T.ShapeGeometry(path,32),ice)
  glow(g,0,0,.03,2,1.64,'#2eeaff',.36)
  return g
 }
 const grin=new T.Shape()
 grin.moveTo(-.48,.16);grin.bezierCurveTo(-.48,.41,-.25,.19,0,.21)
 grin.bezierCurveTo(.25,.19,.48,.41,.48,.16);grin.bezierCurveTo(.43,-.44,-.43,-.44,-.48,.16)
 const mouth=expression(0,-1.37,grin)
 const core=glow(body,0,-1.94,1.64,2,2)
 ball(body,1.76,1.94,1.34,white,0,-1.95,0)
 ball(body,1.72,1.04,1.36,navy,0,-2.52,0)
 ball(body,1.56,.76,1.18,white,0,-3.04,0)
 for(const [r,c] of [[.58,navy],[.48,steel],[.4,blue],[.28,ice],[.19,flat('#efffff')]])ball(body,r,r,.16,c,0,-1.94,1.41+(.58-r)*.34)
 for(const s of [-1,1]){
  const eye=new T.Shape()
  eye.moveTo(-.59,-.26);eye.bezierCurveTo(-.56,.62,.56,.62,.59,-.26)
  eye.bezierCurveTo(.57,-.6,.43,-.13,0,-.13);eye.bezierCurveTo(-.43,-.13,-.57,-.6,-.59,-.26)
  eyes.push(expression(s*1.33,-.46,eye))
  // Convex optics with a luminous limbal ring, twin glints and moving pupil.
  const lens=detail(head)
  lens.position.set(s*1.13,-.42,glass(s*1.13,-.42)+.035)
  lens.rotation.y=s*.14
  lenses.push(lens)
  ball(lens,.53,.63,.105,navy)
  ball(lens,.49,.59,.099,blue,0,0,.04)
  ball(lens,.45,.55,.096,ice,0,0,.065)
  const pupil=group(lens,0,.02,.09)
  lens.userData.pupil=pupil
  ball(pupil,.342,.437,.115,flat('#05162f'))
  ball(pupil,.136,.154,.045,flat('#ffffff'),-.132,.186,.107)
  ball(pupil,.059,.067,.033,ice,.144,-.116,.116)
  glow(lens,0,-.37,.18,1.48,.82,'#22eaff',.33)
  for(let j=0;j<3;j++){
   const x=s*(1.6+j*.13),y=-1.03+j*.024
   ball(faceTrim,.035,.075,.024,flat('#ffaf9c'),x,y,glass(x,y)+.028).rotation.z=-.33
  }
  const earpiece=detail(head)
  for(const [r,w,c] of [[.51,.033,alloy],[.41,.021,ice]]){
   const ring=bezel(earpiece,s*3.54,-.37,0,r,w,c)
   ring.rotation.y=s*Math.PI/2;ring.scale.y=1.32
  }
  for(let j=0;j<4;j++){
   const x=s*(1.65+.13*j),y=.89+.05*j
   ball(faceTrim,.037,.105,.039,navy,x,y,armor(x,y)+.01).rotation.z=-s*.24
  }
  for(const t of [.42,.48,.82]){
   const a=[2.06+.82*t,1.37+1.25*t]
   link(faceTrim,[s*a[0],a[1],0],[s*(a[0]+.027),a[1]+.041,0],.134,t>.8?gold:navy)
  }
  for(const [x,r,c] of [[2.96,.54,navy],[3.05,.47,steel],[3.21,.33,gold],[3.29,.27,blue]])
   ball(head,r,1.04-(x-2.96)*.64,.84,c,s*x,-.37,0)
  link(head,[s*2.06,1.37,0],[s*2.88,2.62,0],.105,steel)
  ball(head,.36,.38,.42,steel,s*2.28,1.66,0)
  ball(head,.22,.22,.22,ice,s*2.88,2.62,0)
  glow(head,s*2.88,2.62,.22,1.58,1.58)
  for(const [x,c] of [[1.17,steel],[2.06,gold]]){
   const arc=[]
   for(let i=0;i<=14;i++){
    const t=i/14,u=s*x*(1+.12*t),v=(x>2?.52:1.05)+t*(x>2?1.15:1.26)
    arc.push([u,v,armor(u,v)+.01])
   }
   stroke(head,arc,.033,c)
  }
  stroke(head,[[s*.64,1.09,2.05],[s*.8,1.37,1.9],[s*1.17,1.44,1.74]],.027,blue)
  stroke(body,[[s*.95,-.67,.85],[s*1.14,-1.37,.98],[s*.89,-1.65,1.16],[s*.8,-2.01,1.21]],.043,gold)
  stroke(body,[[s*.98,-2.3,1.14],[s*.68,-2.6,1.29],[s*.53,-3.06,1.14]],.033,blue)
  const arm=group(body,s*1.46,-1.24,0)
  arms.push(arm)
  ball(arm,.53,.48,.53,white,.38*s,.12,0)
  link(arm,[0,0,0],[1.14*s,.04,0],.38,steel)
  for(const x of [.34,1.15]){
   ball(arm,.42,.43,.43,navy,x*s,0,0)
   ball(arm,.13,.14,.08,blue,x*s,0,.42)
  }
  const sleeve=group(arm,s*1.74,.42,0)
  sleeve.rotation.z=s*.67
  ball(sleeve,.93,.54,.54,white)
  ball(sleeve,.12,.45,.45,gold,s*.62,0,0)
  const hand=group(arm,s*2.46,.98,.05)
  ball(hand,.5,.47,.34,steel)
  for(const [dx,dy] of [[-.34,.7],[.37,.87],[.73,.53],[.85,.12]]){
   for(const t of [.48,.8]){
    const finger=ball(hand,.142,.224,.145,steel,s*dx*t,dy*t,dx<0?.23:.08)
    finger.rotation.z=-s*Math.atan2(dx,dy)
    fingers.push({finger,s,t,dy})
   }
  }
  const boot=group(body,s*.97,-3.74,0)
  ball(boot,.62,.76,.68,navy)
  ball(boot,.6,.66,.67,white,0,.02,.06)
  stroke(boot,[[s*.34,.33,.53],[s*.28,-.14,.67],[s*.17,-.39,.61]],.034,gold)
  ball(boot,.36,.15,.42,ice,0,-.71,0)
  const jet=group(boot,0,-.73,0)
  jets.push(jet)
  glow(jet,0,-.33,0,1.24,2.22)
  shape(jet,new T.ConeGeometry(.17,.87,20),ice,0,-.38,0).rotation.z=Math.PI
 }
 for(const [x,y,r] of [[-1.82,.43,.11],[-1.56,.55,.066]])ball(head,r,r*.74,.035,ice,x,y,glass(x,y)+.032)
 const smileGroup=group(faceTrim)
 const smile=[]
 for(let j=-10;j<=10;j++){
  const x=j*.05,y=-1.43+.86*x*x
  smile.push([x,y,glass(x,y)+.047])
 }
 stroke(smileGroup,smile,.065,ice)
 for(const [x,y,z] of [smile[0],smile.at(-1)])ball(smileGroup,.065,.065,.065,ice,x,y,z)
 // Follow the curved glass with a narrow gasket.
 const gasket=[]
 for(let j=0;j<=96;j++){
  const a=j*Math.PI/48,x=2.42*Math.sign(Math.cos(a))*Math.abs(Math.cos(a))**.71
  const y=-.51+1.515*Math.sign(Math.sin(a))*Math.abs(Math.sin(a))**.71
  gasket.push(new T.Vector3(x,y,glass(x,y)+.022))
 }
 shape(faceTrim,new T.TubeGeometry(new T.CatmullRomCurve3(gasket,true),144,.021,8,true),alloy)
 bezel(chest,0,-1.94,1.402,.584,.062,alloy)
 bezel(chest,0,-1.94,1.556,.442,.024,gold)
 const rotor=group(chest,0,-1.94,1.565)
 for(let i=0;i<12;i++){
  const a=i*Math.PI/6
  const tick=shape(rotor,new T.BoxGeometry(.05,.093,.035),i%3?steel:ice,.502*Math.sin(a),.502*Math.cos(a),0)
  tick.rotation.z=-a
 }
 for(const s of [-1,1]){
  const cuff=detail(arms[s===1?1:0])
  bezel(cuff,1.15*s,0,.406,.206,.039,alloy)
  for(const x of [.79,.91])bezel(cuff,s*x,.025,0,.38,.037,navy).rotation.y=Math.PI/2
  const nozzle=detail(jets[s===1?1:0])
  for(const [y,r,c] of [[.1,.42,steel],[-.016,.367,gold],[-.105,.31,ice]]){
   bezel(nozzle,0,y,0,r,.043,c).rotation.x=Math.PI/2
  }
 }
 bot.traverse(o=>{
  if(!o.isMesh)return
  for(const [color,m] of finishes)if(o.material===mats.get(color))o.material=m
  if(o.material===pearl)o.userData.surface='ceramic'
  if(o.material===visor)o.userData.surface='visor'
 })
 bot.userData.studio={details,lenses,eyes,mouth,pearl,visor}
 const cubes=[],lines=[]
 for(const s of [-1,1]){
  let prev=[]
  for(let i=0;i<10;i++){
   const row=[]
   for(let j=0;j<5;j++){
    const pt=[s*(2.2+i*1.46+.51*Math.sin(j*7+i*3)),-3.92+j*1.49+.51*Math.cos(i*5+j*2),-5]
    row.push(pt)
    if(i)lines.push(...prev[j],...pt)
    if(j)lines.push(...row[j-1],...pt)
    if(i&&j)lines.push(...prev[j-1],...pt)
    if((i+j)%3===0){
     const c=j===3?'#ffdc81':'#59eeff'
     ball(scene,.065,.065,.065,flat(c),...pt);glow(scene,pt[0],pt[1],-4.9,.83,.83,c)
    }
   }
   prev=row
  }
  for(const [x,y,r] of [[4.72,1.35,.53],[3.3,-3.21,.43],[5.77,-2.2,.72]]){
   const cube=at(scene,new T.LineSegments(new T.EdgesGeometry(new T.BoxGeometry(r,r,r)),new T.LineBasicMaterial({color:0x83efff})),x*s,y*s,-4)
   cube.rotation.x=.52;cubes.push(cube);glow(scene,x*s,y*s,-4,1.65,1.65)
  }
 }
 const net=new T.BufferGeometry()
 net.setAttribute('position',new T.Float32BufferAttribute(lines,3))
 scene.add(new T.LineSegments(net,new T.LineBasicMaterial({color:0x58dfff,transparent:true,opacity:.29})))
 // Milo assembles a small hologram while the current request is pending.
 const holo=group(bot,0,-1.62,3.1)
 const lattice=new T.EdgesGeometry(new T.BoxGeometry(.84,.84,.84))
 const glowLines=new T.LineBasicMaterial({color:0x70fff0})
 const hologram=at(holo,new T.LineSegments(lattice,glowLines))
 shape(hologram,new T.BoxGeometry(.82,.82,.82),new T.MeshBasicMaterial({color:'#006993',transparent:true,opacity:.72}))
 glow(holo,0,0,0,2.4,2.4,'#36e9ff',.72)
 const orbit=Array.from({length:6},(_,i)=>ball(holo,.058,.058,.058,i%2?ice:flat('#ffe692')))
 const composer=document.getElementById('composer')
 const turn=spring(24),tilt=spring(22)
 renderer.domElement.dataset.physics='angular and vertical springs'
 let effort=0
 const reduced={get matches(){return document.documentElement.classList.contains('lessMotion')}}
 let mode='Ready',yaw=0,pitch=0,drag=null,lookX=0,lookY=0,waveEnd=0,last=0
 function resize(){
  const {clientWidth:W,clientHeight:H}=host
  const w=W-studioRight(),h=Math.max(1,H-studioBottom())
  if(!w||!h)return
  const span=Math.max(h<400?12.8:14.3,11.6*h/w)
  Object.assign(camera,{left:-span*w/h/2,right:span*(W-w/2)/h,top:span/2,bottom:span*(.5-H/h)})
  camera.updateProjectionMatrix();renderer.setSize(W,H)
 }
 new ResizeObserver(resize).observe(document.getElementById('studio'));resize()
 const wave=()=>{waveEnd=performance.now()+1800}
 canvas.onpointerdown=e=>{if(playing)focusGame();else stopCinema();canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,yaw,pitch]}
 canvas.onpointermove=e=>{
  lookX=e.offsetX/Math.max(1,host.clientWidth-studioRight())-.5;lookY=e.offsetY/Math.max(1,host.clientHeight-studioBottom())-.5
  if(playing&&!drag&&e.pointerType==='mouse'&&document.activeElement===canvas&&!e.buttons){
   yaw-=T.MathUtils.clamp(e.movementX,-60,60)*.004
   pitch=T.MathUtils.clamp(pitch+T.MathUtils.clamp(e.movementY,-60,60)*.003,-.4,.52)
   basis=yaw
  }
  if(drag){yaw=drag[2]+(e.clientX-drag[0])*(playing?-.007:.011)
   if(playing)basis=yaw
   pitch=T.MathUtils.clamp(drag[3]+(e.clientY-drag[1])*.006,playing?-.4:-.58,.52)}
 }
 canvas.onpointerleave=()=>{lookX=lookY=0}
 canvas.onpointerup=e=>{if(drag&&Math.abs(e.clientX-drag[0])+Math.abs(e.clientY-drag[1])<6)wave();drag=null}
 canvas.onpointercancel=()=>drag=null
 let set=null,rig=null,revision=0,direction=null,startedAt=null,elapsed=0
 function resetCamera(){
  camera.position.set(0,0,16);camera.lookAt(0,0,0)
  camera.zoom=1;camera.updateProjectionMatrix()
  delete canvas.dataset.shot
 }
 function stopCinema(){
  startedAt=null;elapsed=0;resetCamera()
 }
 function replayCinema(){
  exitPlay()
  stopCinema();yaw=pitch=0
  if(direction)startedAt=performance.now()
 }
 function direct(ms){
  if(startedAt===null)return
  if(reduced.matches||matchMedia('(prefers-reduced-motion: reduce)').matches){stopCinema();return}
  elapsed+=Math.min(100,ms-startedAt)
  startedAt=ms
  let frame=elapsed*direction.fps/1000
  for(const shot of direction.shots){
   if(frame>=shot.frames){frame-=shot.frames;continue}
   const f=frame/shot.frames,t=f*f*(3-2*f)
   const [from,to]=shot.camera
   const [az,el,zoom]=from.map((v,i)=>v+(to[i]-v)*t)
   camera.position.setFromSphericalCoords(16,Math.PI/2-el,az)
   camera.lookAt(0,0,0);camera.zoom=zoom;camera.updateProjectionMatrix()
   canvas.dataset.shot=shot.recipe
   return
  }
  stopCinema()
 }

 // Keep the controller outside the rig so a streamed replacement preserves play.
 const play=document.createElement('button'),pad=document.createElement('div')
 play.id='playMilo';play.type='button';play.hidden=true;play.textContent='▶  Play as Milo'
 pad.id='miloPad';pad.hidden=true
 pad.innerHTML='<div id="miloStick" role="group" aria-label="Move Milo. Drag in any direction."><i></i></div><span>← → Turn · ↑ ↓ Move · Mouse to look · Esc to exit</span><button aria-label="Turn left" data-motion="a">←</button><button aria-label="Move forward" data-motion="w">↑</button><button aria-label="Move back" data-motion="s">↓</button><button aria-label="Turn right" data-motion="d">→</button><button data-motion="space">Jump</button><button type="button" title="Return to preview (Esc)">Exit</button>'
 const studio=document.getElementById('studio')
 studio.append(play)
 document.getElementById('welcome').after(pad)
 const keys=new Set(),offset=new T.Vector3(),follow=new T.Vector3()
 let playing=false,travel='Jump',gravity=17,heading=0,height=0,vertical=0,rest=0,baseScale,playSet,groundFloor=0
 // Lock the movement basis for a held direction. Feeding camera yaw back
 // into a held lateral key would turn a straight path into a circle.
 let basis=0,steering=false
 const stick=pad.querySelector('#miloStick')
 const axis=new T.Vector2()
 let pointer=null
 function centerStick(){
  const id=pointer
  pointer=null
  axis.set(0,0)
  stick.firstElementChild.style.transform=''
  if(id!==null&&stick.hasPointerCapture(id))stick.releasePointerCapture(id)
 }
 function steer(e){
  if(e.pointerId!==pointer)return
  const rect=stick.getBoundingClientRect()
  const radius=(rect.width-stick.firstElementChild.offsetWidth)/2-4
  if(radius<=0)return centerStick()
  axis.set(e.clientX-rect.left-rect.width/2,e.clientY-rect.top-rect.height/2).clampLength(0,radius)
  stick.firstElementChild.style.transform='translate('+axis.x+'px,'+axis.y+'px)'
  // Ignore thumb jitter, then scale smoothly from a crawl to full speed.
  axis.setLength(Math.max(0,(axis.length()/radius-.12)/.88))
 }
 stick.onpointerdown=e=>{
  if(!playing||pointer!==null||e.button!==0)return
  e.preventDefault()
  focusGame()
  pointer=e.pointerId
  stick.setPointerCapture(pointer)
  steer(e)
 }
 stick.onpointermove=steer
 stick.onpointerup=stick.onpointercancel=stick.onlostpointercapture=e=>{
  if(e.pointerId===pointer)centerStick()
 }
 const campusRun={direction:0,time:0,blend:0,blur:0}
 const lowMotion=matchMedia('(prefers-reduced-motion: reduce)')
 const clearKeys=()=>{campusRun.direction=campusRun.time=campusRun.blend=campusRun.blur=0;keys.clear();drag=null;centerStick()}
 window.addEventListener('resize',centerStick)
 const focusGame=()=>canvas.focus({preventScroll:true})
 function exitPlay(){
  if(!playing)return
  set?.hide?.();clearKeys();playing=false;steering=false
  delete canvas.dataset.elevation;delete canvas.dataset.heading;delete canvas.dataset.cameraYaw
  studio.classList.remove('miloPlaying')
  pad.hidden=true;play.hidden=!rig;canvas.removeAttribute('tabindex');canvas.removeAttribute('aria-label');delete canvas.dataset.travel
  delete rig.model.userData.turnLean
  delete rig.model.userData.stagger
  delete rig.model.userData.runBlend
  delete rig.model.userData.sprinting
  delete canvas.dataset.runBlend
  delete canvas.dataset.motionBlur
  releaseBlur()
  delete rig.model.userData.walking
  delete rig.model.userData.gait
  rig.model.position.set(0,0,0);rig.model.scale.copy(baseScale)
  if(playSet){playSet.scene.remove(rig.model);scene.add(rig.model);playSet.dispose();playSet=null}
  yaw=pitch=0;stopCinema()
 }
 function fitPlayer(){
  const model=rig.model
  baseScale=model.scale.clone()
  model.userData.walking=false
  if(model.userData.legLength)model.userData.gait=advanceGait({phase:.25,weight:0,jump:0},0,1,0,false)
  rig.tick(0)
  model.rotation.set(0,heading-(model.userData.forwardYaw||0),0)
  model.scale.multiplyScalar(.39)
  const bounds=new T.Box3().setFromObject(model)
  rest=travel==='Jump'?-3.62-(Number.isFinite(bounds.min.y)?bounds.min.y:0):-.65
 }
 function resumeCampus(){
  const pos=set?.resume?.()
  if(!pos)return
  offset.set(pos.x,0,pos.z)
  height=groundFloor=set.elevation(pos.x,pos.z)
  heading=pos.heading;yaw=pos.yaw;pitch=pos.pitch
 }
 async function enterPlay(){
  if(playing||!rig||studio.classList.contains('inWorld'))return
  if(!set){
   const id=revision
   const background=await (await import('./milo-set.js')).createSet({place:'open ground',layout:'outdoors',objects:[],landmark:[],light:'day'})
   if(id!==revision||playing||studio.classList.contains('inWorld')){background.dispose();return}
   playSet=background;playSet.attach(rig.model)
  }
  stopCinema();yaw=pitch=0;clearKeys()
  playing=true;studio.classList.add('miloPlaying')
  play.hidden=true;pad.hidden=false
  offset.set(0,0,0);height=vertical=basis=0;heading=rig.model.userData.showFace?0:Math.PI;steering=false
  resumeCampus()
  fitPlayer();canvas.tabIndex=0;canvas.setAttribute('aria-label','Play as Milo. Left and right to turn, up and down to move, mouse to look, Space to '+travel+', Escape to exit.');focusGame()
 }
 play.onclick=enterPlay
 pad.lastElementChild.onclick=()=>{exitPlay();play.focus()}
 const alias={arrowup:'w',arrowdown:'reverse',arrowleft:'left',arrowright:'right',' ':'space'}
 function rotatePlayer(angle){
  yaw+=angle
  basis=yaw
  heading=yaw+Math.PI
 }
 function press(k){
  if(set?.recovery)return
  // Even a short tap between frames should visibly turn the player.
  if(!keys.has(k)&&(k==='left'||k==='right'))rotatePlayer(k==='left'?.055:-.055)
  if(k==='space'&&travel==='Jump'&&height<=groundFloor+.08&&!keys.has(k))vertical=gravity<17?4.8:7
  keys.add(k)
 }
 canvas.addEventListener('keydown',e=>{
  if(!playing||e.metaKey||e.ctrlKey||e.altKey)return
  const key=e.key.toLowerCase(),k=alias[key]||key
  if(key==='shift'){keys.add('shift');return}
  if(k==='e'&&set?.meet){e.preventDefault();e.stopPropagation();if(!e.repeat)set.meet();return}
  if(k==='escape'){exitPlay();play.focus();return}
  if(!['a','d','w','s','space','left','right','reverse'].includes(k))return
  e.preventDefault();e.stopPropagation();if(!e.repeat)press(k)
 })
 canvas.addEventListener('keyup',e=>{const k=e.key.toLowerCase();keys.delete(alias[k]||k)})
 canvas.addEventListener('blur',clearKeys)
 window.addEventListener('blur',clearKeys)
 document.addEventListener('visibilitychange',clearKeys)
 for(const button of pad.querySelectorAll('[data-motion]')){
  button.type='button'
  const k=({a:"left",d:"right",s:"reverse"})[button.dataset.motion]||button.dataset.motion
  button.onpointerdown=e=>{
   e.preventDefault();button.setPointerCapture(e.pointerId);focusGame();press(k)
  }
  button.onlostpointercapture=()=>keys.delete(k)
  button.onclick=e=>{if(!e.detail){focusGame();press(k);setTimeout(()=>keys.delete(k),200)}}
 }
 // Sample the resolved frame so scene lighting and tone mapping stay intact.
 // Only the 3D canvas is affected. Keep the centre and HUD sharp.
 let blurPass
 function releaseBlur(){
  if(!blurPass)return
  blurPass.texture.dispose();blurPass.quad.geometry.dispose();blurPass.quad.material.dispose()
  blurPass=null
 }
 function runningBlur(amount){
  const {width,height}=canvas
  if(!width||!height)return
  if(blurPass&&(blurPass.texture.image.width!==width||blurPass.texture.image.height!==height))releaseBlur()
  if(!blurPass){
   const texture=new T.FramebufferTexture(width,height)
   texture.minFilter=texture.magFilter=T.LinearFilter
   const material=new T.ShaderMaterial({
    depthTest:false,depthWrite:false,toneMapped:false,
    uniforms:{frame:{value:texture},strength:{value:0}},
    vertexShader:`varying vec2 st;
     void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`uniform sampler2D frame;uniform float strength;varying vec2 st;
     void main(){
      vec2 ray=st-vec2(.5,.54);
      float edge=smoothstep(.24,.57,length(ray*vec2(1.1,.65)));
      vec2 delta=ray*(strength*edge*.005);
      vec4 sum=texture2D(frame,st);
      if(edge>0.){
       for(int i=1;i<7;i++)sum+=texture2D(frame,st+float(i)*delta);
       sum/=7.;
      }
      gl_FragColor=sum;
     }`
   })
   const quad=new T.Mesh(new T.PlaneGeometry(2,2),material)
   quad.frustumCulled=false
   blurPass={texture,quad,camera:new T.OrthographicCamera(-1,1,1,-1,0,1)}
  }
  const {texture,quad,camera:screen}=blurPass
  renderer.copyFramebufferToTexture(texture)
  quad.material.uniforms.strength.value=amount
  renderer.render(quad,screen)
 }
 function advancePlayer(delta){
  const dt=Math.min(.09,delta),air=travel!=='Jump'
  const refuge=set?.trafficStep?.(offset.x,offset.z,height,dt)
  if(refuge){
   clearKeys()
   offset.x=refuge.x;offset.z=refuge.z
   height=groundFloor=set.elevation(offset.x,offset.z)
   vertical=0
  }
  const stun=set?.recovery||0
  if(stun){keys.clear();axis.set(0,0);vertical=0}
  rig.model.userData.stagger=reduced.matches||lowMotion.matches?0:T.MathUtils.smoothstep(stun,0,1.3)
  const turn=Number(keys.has('left'))-Number(keys.has('right'))
  if(set?.conversing)heading=rig.model.rotation.y+(rig.model.userData.forwardYaw||0)
  if(turn)rotatePlayer(turn*dt*2.1)
  const backKey=keys.has('reverse')
  const x=axis.x+Number(keys.has('d'))-Number(keys.has('a')),z=axis.y+Number(backKey||keys.has('s'))-Number(keys.has('w'))
  const moving=!!(x||z)
  if(!steering||drag)basis=yaw
  steering=moving
  const body=rig.model.userData,leg=body.legLength*rig.model.scale.y
  const campus=body.celesteMotion&&set?.source==='Medallion University'
  const sprinting=Boolean(keys.has('shift')||set?.sprinting)
  // Keep the camera facing forward while Celeste backs up. A reversal
  // starts a fresh hold, even when both key events arrive in one frame.
  const reverse=backKey||(campus&&z>0&&Math.abs(x)<z)
  const direction=campus&&!set.conversing&&!set.pendingTeleport&&Math.abs(z)>.55?Math.sign(z):0
  if(direction!==campusRun.direction){
   campusRun.direction=direction
   campusRun.time=campusRun.blend=0
  }
  const push=direction!==0
  const basePace=body.gait&&!air?leg*2.18:4.8
  const pace=basePace*(campus?1+4*campusRun.blend:1+.65*Number(sprinting))
  const speed=pace*dt/Math.max(1,Math.hypot(x,z)),cs=Math.cos(basis),sn=Math.sin(basis)
  const dx=(x*cs+z*sn)*speed,dz=(z*cs-x*sn)*speed
  if(moving&&(turn||reverse)){
   heading=yaw+Math.PI
  }else if(moving){
   heading=Math.atan2(dx,dz)
   if(!drag){
    const delta=heading-Math.PI-yaw
    yaw+=Math.atan2(Math.sin(delta),Math.cos(delta))*(reduced.matches?1:1-Math.exp(-4.6*dt))
   }
  }
  const world=set||playSet
  if(world.pendingTeleport){
   const tp=world.pendingTeleport;world.pendingTeleport=null
   offset.x=tp.x;offset.z=tp.z
   const tpFloor=world.elevation?world.elevation(tp.x,tp.z,0):0
   height=groundFloor=tpFloor;vertical=0
  }
  const clear=world.clear||((x,z)=>world.barriers.every(b=>height>b.h||Math.hypot(x-b.x,z-b.z)>b.radius))
  const oldX=offset.x,oldZ=offset.z,prevFloor=groundFloor
  // Keep collision samples close together even at full sprint on slow frames.
  const steps=campus?Math.max(1,Math.ceil(Math.hypot(dx,dz)/.2)):1
  for(let i=0;i<steps;i++){
   const nextX=world.clear?offset.x+dx/steps:T.MathUtils.clamp(offset.x+dx,-13,13)
   const nextZ=world.clear?offset.z+dz/steps:T.MathUtils.clamp(offset.z+dz,-10,9)
   if(clear(nextX,offset.z,height,offset.x,offset.z))offset.x=nextX
   if(clear(offset.x,nextZ,height,offset.x,offset.z))offset.z=nextZ
  }
  const distance=Math.hypot(offset.x-oldX,offset.z-oldZ)
  groundFloor=world.elevation?world.elevation(offset.x,offset.z,height):0
  if(air)height=T.MathUtils.clamp(height+(keys.has('space')?4:-2)*dt,groundFloor,groundFloor+4)
  else{
   const onStair=height<=groundFloor+.16&&vertical<=0
   if(onStair){
    height+=(groundFloor-height)*Math.min(1,18*dt)
    if(Math.abs(height-groundFloor)<.005)height=groundFloor
    vertical=0
   }else{
    vertical-=gravity*dt
    height=Math.max(groundFloor,height+vertical*dt)
    if(height<=groundFloor){height=groundFloor;vertical=0}
   }
  }
  const grounded=!air&&height<=groundFloor+.14
  body.walking=grounded&&distance>1e-6
  body.stairSlope=distance>1e-4?T.MathUtils.clamp((groundFloor-prevFloor)/Math.max(distance,.04),-1,1):0
  // Drive the animation from actual travel, including partial joystick input
  // and sliding along walls. Holding forward against a wall cannot build speed.
  const progress=push&&body.walking?Math.min(1,distance/Math.max(.0001,dt*pace)):0
  campusRun.time=progress>.5?Math.min(1.3,campusRun.time+dt):0
  const target=progress*(sprinting?1:T.MathUtils.smoothstep(campusRun.time,.30,.92))
  campusRun.blend+=(target-campusRun.blend)*(1-Math.exp(-dt*(target?9:16)))
  const run=body.runBlend=progress?campusRun.blend:0
  body.sprinting=run>.5
  if(campus){
   const quiet=reduced.matches||lowMotion.matches||set.conversing
   const amount=T.MathUtils.smoothstep(run,.28,1)
   campusRun.blur=quiet?0:campusRun.blur+(amount-campusRun.blur)*(1-Math.exp(-dt*14))
   body.sprintView=campusRun.blur
   canvas.dataset.runBlend=run.toFixed(2)
   canvas.dataset.motionBlur=campusRun.blur.toFixed(2)
  }else campusRun.blur=0
  // At 5× pace, travel 4.73 leg lengths per cycle (~4.6 footfalls/s).
  const strideScale=1+1.75*run
  if(body.gait)advanceGait(body.gait,distance/strideScale,leg,dt,air||!grounded,reverse,turn*dt*2.1)
  if(run&&body.gait&&!air&&grounded){
   // Keep each planted foot still in world space. Shorten ground contact
   // as the stride grows, then tuck the heel before driving the knee forward.
   const g=body.gait,stride=1.72*strideScale,contact=.5/strideScale
   for(const k of [-1,1]){
    const step=g[k],phase=(g.phase+(k<0?.5:0))%1
    const cycle=(phase+.75+contact/2)%1
    const recovery=T.MathUtils.clamp((cycle-contact)/(1-contact),0,1)
    const swing=Math.sin(Math.PI*recovery)
    const reach=stride*(contact/2-cycle+T.MathUtils.smoothstep(recovery,0,1))
    const lift=swing*swing*(.43+.13*Math.sin(2*Math.PI*recovery))
    step.forward=reach*g.weight
    step.lift=T.MathUtils.lerp(step.lift,lift*g.weight,run)
   }
  }
  offset.y=rest+height+(world.footPlacement?.(offset.x,offset.z,dt,body,leg,heading)||0)
  if(world.footPlacement||world.elevation)canvas.dataset.elevation=(offset.y-rest).toFixed(2)
  world.checkpoint?.(offset.x,offset.z,heading,yaw,pitch)
  rig.model.position.copy(offset)
  const forward=rig.model.rotation.y+(rig.model.userData.forwardYaw||0)
  const angle=heading-forward
  if(body.celesteMotion)body.turnLean=T.MathUtils.clamp(.55*turn+Math.atan2(Math.sin(angle),Math.cos(angle)),-1,1)
  rig.model.rotation.y+=Math.atan2(Math.sin(angle),Math.cos(angle))*(reduced.matches?1:1-Math.exp(-14*dt))
  const right=Math.min(1,host.clientWidth/host.clientHeight)
  const snView=Math.sin(yaw),csView=Math.cos(yaw)
  const reach=(6.7+1.1*(1-right))*Math.cos(pitch)
  const shoulder=1.16*right
  follow.set(offset.x+shoulder*csView,rest+height+.72,offset.z-shoulder*snView)
  camera.position.set(snView*reach,1.8+pitch*5,csView*reach)
  canvas.dataset.heading=(rig.model.rotation.y+(rig.model.userData.forwardYaw||0)).toFixed(3)
  canvas.dataset.cameraYaw=yaw.toFixed(3)
  canvas.dataset.travel=[offset.x,height,offset.z].map(v=>v.toFixed(2)).join(',')
  return world
 }
 let quality=register(renderer,scene,camera,null,{level:'cinematic'},bot)
 function actorName(){
  return rig?.model.children.find(child=>child.userData.actor)?.userData.actor
 }
 let paintedRig
 async function verifyActor(name){
  const expected=rig
  for(let frame=0;frame<30&&expected&&expected===rig;frame++){
   if(paintedRig===expected&&actorName()===name&&!renderer.getContext().isContextLost())return true
   await new Promise(requestAnimationFrame)
  }
  return false
 }
 async function transform(spec,stream,keepScene=false,progressive=false){
  const id=++revision
  if(spec?.sculpt&&!spec.sculpt.rigChecked)spec={...spec,sculpt:miloGeometry(spec.sculpt,spec.actors,spec.setting?.place)}
  const next=spec?.ensemble?(await import('./ensemble.js')).ensemble({...spec,restored:!stream},env):spec?.cast?await (await import('./cast.js')).castRig(spec):spec?.actors?.length?(await import('./milo-rig.js')).makeRig(spec,env):null
  // A model-only refinement inherits the playable environment and camera.
  if(playing&&next&&!spec.setting&&(set||playSet))keepScene=true
  const campus=spec?.cast==='celeste'&&spec.setting?.place==='campus'
  let backdrop
  try{backdrop=keepScene?set:campus?await (await import('./campus.js')).university():spec?.setting?await (await import('./milo-set.js')).createSet(spec.setting,spec.sculpt,spec.motion,spec.ensemble):null}
  catch(error){next?.dispose();throw error}
  if(id!==revision){next?.dispose();if(!keepScene)backdrop?.dispose();return}
  const continuing=playing&&next&&(backdrop||(keepScene&&playSet))
  if(!continuing)exitPlay()
  const actor=spec?.actors?.[0]
  gravity=spec?.setting?.place==='space'||/low gravity/i.test(spec?.motion||'')?6:17
  const movement={hop:'Jump',run:'Jump',swim:'Swim',fly:'Fly',float:'Fly'}
  travel=movement[actor?.animation]??(actor?.body==='swimmer'?'Swim':actor?.body==='flyer'||spec?.setting?.place==='space'?'Fly':'Jump')
  pad.querySelector('[data-motion=space]').textContent=travel
  play.textContent=spec?.cast==='celeste'?'▶  Play as Celeste':'▶  Play as Milo'
  play.hidden=!next||playing
  quality.dispose()
  if(playSet){playSet.scene.remove(rig.model);if(!keepScene){playSet.dispose();playSet=null}}
  if(set){set.scene.remove(rig?.model||bot);if(!keepScene)set.dispose();scene.add(bot)}
  set=backdrop
  if(set)canvas.dataset.setting=set.source
  else delete canvas.dataset.setting
  if(rig){scene.remove(rig.model);rig.dispose()}
  direction=spec?.cinema?.shots?.length?spec.cinema:null
  if(!keepScene){stopCinema();turn(0,0,true);tilt(0,0,true);if(!continuing)yaw=pitch=0}
  paintedRig=null;rig=next;bot.visible=!rig
  if(rig&&spec.avatar){
   rig.model.userData.showFace=!campus
   if(continuing){yaw=pitch=0;heading=campus?Math.PI:0;offset.set(0,0,0);height=vertical=0;clearKeys()}
  }
  bot.scale.setScalar(set&&!rig ? .63 : 1)
  if(playSet&&rig)playSet.attach(rig.model)
  else if(set&&rig)set.attach(rig.model)
  else if(set)set.scene.add(bot)
  else if(rig)scene.add(rig.model)
  rig?.tick(0)
  if(continuing&&campus&&!keepScene)resumeCampus()
  if(continuing){fitPlayer();if(document.activeElement===document.body)focusGame()}
  const bind=profile=>register(renderer,set?.scene||scene,set?.lens||camera,spec?.cast?null:rig?.model,profile,rig?.model||bot)
  const finish={...spec?.refinement,level:spec?.refinement?.level==='preview'?'preview':'cinematic'}
  if(progressive&&next&&finish.level==='cinematic'){
   // Let a playable frame paint first. Refine the existing rig without resetting movement.
   const initial=quality=bind({level:'preview'})
   requestAnimationFrame(()=>requestAnimationFrame(()=>{
    if(id===revision&&quality===initial&&initial.profile.level==='preview')initial.apply(finish)
   }))
  }else quality=bind(finish)
  delete canvas.dataset.streams
  rig?.start?.(install=>{
   const profile=quality.profile
   quality.dispose()
   try{install();rig.tick(0)}finally{quality=bind(profile)}
   canvas.dataset.streams=String(rig.streams)
  },stream?.progress,stream?.signal)
 }
 renderer.setAnimationLoop(ms=>{
  if(document.getElementById('skybell')?.getClientRects().length)return
  if(studio.classList.contains("inWorld")){exitPlay();return}
  if(document.hidden||ms-last<(reduced.matches?100:32))return
  const dt=(ms-last)/1000
  last=ms
  const t=reduced.matches?0:ms*.001,active=['Speaking','Writing','Listening'].includes(mode),thinking=mode==='Thinking'
  const busy=composer.dataset.work==='busy'
  effort+=((busy?1:0)-effort)*(reduced.matches?1:.18)
  holo.visible=effort>.015
  holo.scale.setScalar(effort)
  hologram.rotation.set(.46+t*.54,t*1.64,.22)
  orbit.forEach((point,i)=>{
   const a=t*2.8+i*Math.PI/3
   point.position.set(1.05*Math.cos(a),.31*Math.sin(a),.74*Math.sin(a))
  })
  // Keep the hover height fixed. Idle expression belongs to the head and hands.
  const breath=Math.sin(t*2.1)
  bot.position.y=.07
  if(!reduced.matches&&mode==='Ready'&&t%14>12.5)waveEnd=ms+80
  if(!rig){bot.rotation.y=turn(yaw,dt,reduced.matches);bot.rotation.x=tilt(pitch,dt,reduced.matches)}
  head.rotation.y=lookX*.44+(thinking?-.26:.035*Math.sin(t))
  head.rotation.x=lookY*.32+(mode==='Typing'?.14:thinking?-.12:.035*breath)
  const greeting=!reduced.matches&&ms<waveEnd
  const tiltTarget=reduced.matches?0:greeting?.13:mode==='Listening'?-.12:0
  head.rotation.z+=(tiltTarget-head.rotation.z)*.16
  head.rotation.x=head.rotation.x*(1-effort)+effort*(.18+.036*Math.sin(t*4))
  head.rotation.y=head.rotation.y*(1-effort)+effort*.11*Math.sin(t*2.2)
  arms.forEach((a,i)=>{
   const target=i&&ms<waveEnd?.53+.28*Math.sin(t*12):(i?1:-1)*(.04*breath+(active?.13:0))
   const side=i?1:-1
   a.rotation.y=-side*effort*(1.49+.08*Math.sin(t*4+i))
   a.rotation.z+=((1-effort)*target-effort*side*(.61+.15*Math.sin(t*4+i)) -a.rotation.z)*.22
  })
  const polished=!rig&&quality.profile.level!=='preview'
  const smileNow=polished&&mode==='Ready'&&greeting&&waveEnd-ms<750
  eyes.forEach(o=>o.visible=!polished||smileNow)
  mouth.visible=!polished||mode==='Speaking'
  smileGroup.visible=mode!=='Speaking'
  lenses.forEach(lens=>{
   lens.visible=polished&&!smileNow
   lens.scale.y=Math.max(.055,Math.min(1,Math.abs(t%4.15-3.97)*10))*(thinking?.81:1)
   const pupil=lens.userData.pupil
   pupil.position.x=lookX*.12+.032*Math.sin(t*1.6)
   pupil.position.y=.02-lookY*.1+(thinking?.092:.018*Math.sin(t*2))
  })
  rotor.rotation.z=t*(thinking?1.8:.29)
  body.rotation.y=0
  for(const {finger,s,t:segment,dy} of fingers){
   finger.rotation.x=polished?segment*(.32+.27*Math.sin(3*t+dy*4+s)):0
  }
  for(const eye of eyes)eye.scale.y=t%4.15>4.02?.095:thinking?.68:1
  mouth.scale.y=mode==='Speaking'?.58+.66*Math.abs(Math.sin(t*12)):1
  core.scale.setScalar(2+(active||thinking?.7:.25)*Math.sin(t*6))
  jets.forEach((jet,i)=>jet.scale.y=.88+.14*Math.sin(t*14+i))
  cubes.forEach((cube,i)=>cube.rotation.y=t*.23+i)
  const playable=playing?advancePlayer(dt):null
  if(rig){
   if(!playing)direct(ms)
   rig.tick(t);quality.update()
   if(!playing)rig.model.rotation.set(tilt(pitch,dt,reduced.matches),turn(yaw,dt,reduced.matches),reduced.matches?0:ms<waveEnd?.09*Math.sin(t*10):0)
  }
  if(playing){
   playable.render(renderer,camera,t,follow)
   if(campusRun.blur>.01)runningBlur(campusRun.blur)
  }
  else if(set)set.render(renderer,camera,t)
  else renderer.render(scene,camera)
  paintedRig=rig
 })
 let pixalMesh=null,pixalLoadedUrl=null
 async function loadPixal3D(glbUrl){
  if(!glbUrl||glbUrl===pixalLoadedUrl)return
  pixalLoadedUrl=glbUrl
  try{
   const {GLTFLoader}=await import('/warehouse/gltf.js')
   const loader=new GLTFLoader()
   const gltf=await loader.loadAsync(glbUrl)
   const model=gltf.scene
   const bounds=new T.Box3().setFromObject(model)
   const size=bounds.getSize(new T.Vector3())
   const center=bounds.getCenter(new T.Vector3())
   const scale=4.1/Math.max(.001,size.y)
   model.scale.setScalar(scale)
   model.position.set(-center.x*scale,-center.y*scale,-center.z*scale)
   if(pixalMesh)bot.remove(pixalMesh)
   pixalMesh=model
   head.visible=false;body.visible=false
   bot.add(pixalMesh)
  }catch{
   pixalLoadedUrl=null;head.visible=true;body.visible=true
  }
 }
 function applyCue(cue){
  if(!cue)return
  if(cue.accentColor)light.color.set(cue.accentColor)
  if(cue.wave)wave()
 }
 // Copy the original studio rig, independent of the current transformation.
 function arcadePilot(){
  const nodes=new Map()
  function copy(source){
   const o=source.isMesh?new T.Mesh(source.geometry,source.material):source.isSprite?new T.Sprite(source.material):new T.Group()
   o.position.copy(source.position);o.scale.copy(source.scale);o.quaternion.copy(source.quaternion)
   nodes.set(source,o)
   for(const child of source.children)o.add(copy(child))
   return o
  }
  const model=new T.Group()
  model.add(copy(head),copy(body))
  for(const item of [...eyes,mouth])nodes.get(item).visible=false
  model.scale.setScalar(.178)
  return {model,animate(t,run,jump,spin,home=false){
   const wave=home&&(performance.now()<waveEnd||mode==='Speaking'||mode==='Writing')
   nodes.get(head).rotation.set(.08*run,.11*Math.sin(t*2),.05*Math.sin(3*t))
   for(const eye of lenses)nodes.get(eye).scale.y=Math.min(1,.07+Math.abs(t%4-3.7)*14)
   for(const [i,arm] of arms.entries()){
    const side=i?1:-1
    nodes.get(arm).rotation.z=side*(wave&&i?.88+.25*Math.sin(t*9):spin?-.36:jump?.48:.08*Math.sin(t*4))
    nodes.get(arm).rotation.y=side*.14+run*.37*Math.sin(t*12)
    nodes.get(jets[i].parent).position.z=side*run*.52*Math.sin(t*12)
    nodes.get(jets[i]).scale.y=jump?1.9:1
   }
   nodes.get(rotor).rotation.z=t*3
  }}
 }
 return {verifyActor,actorName,arcadePilot,enterPlay,exitPlay,transform,replayCinema,wave,reset(){stopCinema();yaw=0;pitch=0},set(v){mode=v},applyCue,loadPixal3D}
}

function studioRight(){return parseFloat(getComputedStyle(document.getElementById('studio')).paddingRight)}
function studioBottom(){return parseFloat(getComputedStyle(document.getElementById('studio')).paddingBottom)}
