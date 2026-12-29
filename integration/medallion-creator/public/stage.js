import * as T from 'three'
import {RoundedBoxGeometry} from '/warehouse/rounded.js'

// All geometry, facial expressions and lighting are generated here.
export function createStage(host){
 const renderer=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'})
 renderer.setPixelRatio(Math.min(2,devicePixelRatio))
 const scene=new T.Scene(),camera=new T.OrthographicCamera(-4,4,4,-4,.1,70)
 camera.position.set(0,1.6,14);camera.lookAt(0,0,0)
 const canvas=renderer.domElement
 host.append(canvas)
 const ivory='#fffaf1',ink='#182047',trim='#4c4aba',orange='#ff8739',gold='#ffc555',aqua='#79ffed'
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
 const box=(p,w,h,d,r,c,...xyz)=>shape(p,new RoundedBoxGeometry(w,h,d,6,r),c,...xyz)
 const sphere=new T.SphereGeometry(1,40,28)
 function ball(p,w,h,d,c,...xyz){const m=shape(p,sphere,c,...xyz);m.scale.set(w,h,d);return m}
 function band(p,r,width,c,...xyz){return shape(p,new T.TorusGeometry(r,width,12,100),c,...xyz)}
 function stroke(p,coords,r,c){return shape(p,new T.TubeGeometry(new T.CatmullRomCurve3(coords.map(a=>new T.Vector3(...a))),28,r,10),c)}
 function emblem(p,coords,c,d=.05){
  const path=new T.Shape(coords.map(([x,y])=>new T.Vector2(x,y)))
  return shape(p,new T.ExtrudeGeometry(path,{depth:d,bevelSize:.022,bevelThickness:.024,bevelSegments:4}),c)
 }
 scene.add(new T.HemisphereLight(0xfffbff,0x9696ec,1.65))
 at(scene,new T.DirectionalLight(0xffeddb,2.05),5,8,6)
 at(scene,new T.DirectionalLight(0xb6dcff,1.45),-6,3,2)
 at(scene,new T.DirectionalLight(0xffe2ff,2.3),-2,5,-6)
 const ambientRing=new T.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.23})
 for(const r of [2.93,3.56]){
  const orbit=band(scene,r,.008,ambientRing,0,.15,-2)
  orbit.rotation.x=.24;orbit.rotation.y=-.26
 }
 const bot=group(scene),head=group(bot,0,.91,0),body=group(bot,0,-.84,0)
 // Sculpted shell, recessed screen, two-tone ear cups and spring aerial.
 box(head,3.15,2.35,1.86,.84,ivory)
 box(head,2.89,1.94,.69,.34,'#c4c8e4',0,-.025,.64)
 box(head,2.78,1.84,.73,.36,ink,0,-.026,.68)
 box(head,2.62,1.69,.60,.30,new T.MeshPhysicalMaterial({color:'#0b1531',clearcoat:.8,roughness:.27}),0,-.02,.78)
 const face=group(head,0,-.04,1.09),eyes=[]
 const light=flat(aqua)
 for(const side of [-1,1]){
  const eye=group(face,side*.54,.1,0)
  box(eye,.225,.51,.075,.038,light)
  for(const sign of [-1,1])ball(eye,.112,.105,.038,light,0,.22*sign,0)
  eyes.push(eye)
  ball(face,.158,.05,.023,flat('#ff939b'),.86*side,-.235,0)
  const ear=group(head,side*1.49,.005,-.09)
  ear.rotation.z=-side*Math.PI/2
  for(const [r,h,y,c] of [[.65,.24,0,ink],[.585,.29,.21,orange],[.48,.12,.385,gold],[.255,.08,.47,ivory]]){
   shape(ear,new T.CylinderGeometry(r,r,h,44),c,0,y,0)
  }
  band(ear,.39,.019,orange,0,.45,0).rotation.x=Math.PI/2
 }
 const smile=stroke(face,[[-.235,-.22,0],[0,-.35,0],[.235,-.22,0]],.048,light)
 for(const side of [-1,1])ball(smile,.048,.048,.048,light,.235*side,-.22,0)
 const mouth=ball(face,.19,.1,.03,light,0,-.27,0)
 stroke(head,[[-.21,1.09,0],[-.26,1.39,0],[-.46,1.59,0]],.065,trim)
 ball(head,.22,.22,.22,gold,-.46,1.59,0)
 ball(head,.06,.05,.04,flat('#fff4ca'),-.405,1.67,.18)
 shape(body,new T.CylinderGeometry(.48,.52,.34,36),ink,0,.6,0)
 box(body,1.88,1.57,1.42,.64,ivory)
 box(body,1.42,.61,1.17,.3,trim,0,-.57,-.04)
 box(body,.89,.53,.15,.075,ink,0,0,.69)
 const levels=[]
 for(let i=-2;i<=2;i++)levels.push(box(body,.068,.24,.05,.023,i===0?flat('#ffbb60'):light,i*.128,0,.786))
 const arms=[]
 for(const side of [-1,1]){
  const arm=group(body,1.01*side,.29,0)
  arms.push(arm)
  ball(arm,.29,.29,.29,ink)
  box(arm,.51,.86,.55,.25,ivory,0,-.43,0)
  band(arm,.225,.067,orange,0,-.72,0).rotation.x=Math.PI/2
  ball(arm,.275,.33,.3,ivory,0,-.98,0)
  ball(arm,.14,.2,.15,ivory,-side*.18,-.92,.17)
  for(let i=-1;i<=1;i++)ball(arm,.102,.195,.125,ivory,.158*i,-1.186+Math.abs(i)*.044,.04)
  const foot=group(body,side*.46,-.94,0)
  box(foot,.69,.55,.98,.26,ivory,0,0,.12)
  box(foot,.60,.16,.87,.08,trim,0,-.21,.12)
 }
 const glow=document.createElement('canvas');glow.width=glow.height=128
 const ctx=glow.getContext('2d'),fade=ctx.createRadialGradient(64,64,0,64,64,64)
 fade.addColorStop(0,'rgba(34,26,106,.61)');fade.addColorStop(1,'rgba(34,26,106,0)')
 ctx.fillStyle=fade;ctx.fillRect(0,0,128,128)
 const shadow=shape(scene,new T.PlaneGeometry(4.6,.87),new T.MeshBasicMaterial({map:new T.CanvasTexture(glow),transparent:true,depthWrite:false}),0,-2.64,.1)
 for(const [r,c] of [[1.75,.5],[2.1,.27]]){
  const ring=band(scene,r,.014,new T.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:c}),0,-2.64,0);ring.rotation.x=1.21
 }
 const props=[]
 function card(x,y,angle,color){
  const g=group(scene,x,y,-.4);g.rotation.set(.09,-Math.sign(x)*.37,angle)
  box(g,1.03,1.03,.32,.155,color)
  props.push({g,x,y,angle});return group(g,0,0,.17)
 }
 const heart=card(-2.54,1.24,.19,'#ff5474')
 emblem(heart,Array.from({length:60},(_,i)=>{const t=i*Math.PI/30;return [.019*16*Math.sin(t)**3,.019*(13*Math.cos(t)-5*Math.cos(2*t)-2*Math.cos(3*t)-Math.cos(4*t))+.03]}),ivory)
 emblem(card(2.49,1.74,-.19,orange),[[-.15,-.255],[.27,0],[-.15,.255]],ivory)
 const chat=card(2.62,-1.16,-.2,'#68e7d9')
 box(chat,.73,.49,.09,.045,ivory)
 emblem(chat,[[-.22,-.18],[-.25,-.35],[0,-.18]],ivory)
 for(let i=-1;i<=1;i++)ball(chat,.055,.055,.03,trim,i*.18,0,.065)
 for(const [x,y,r] of [[-2.51,-.98,.21],[1.38,2.5,.115],[-1.96,2.39,.085],[2.81,.34,.07],[-2.9,-1.38,.08]]){
  const star=group(scene,x,y,-.25)
  star.scale.setScalar(r)
  emblem(star,[[0,1],[.26,.27],[.95,0],[.26,-.27],[0,-1],[-.26,-.27],[-.95,0],[-.26,.27]],flat('#ffedb3'))
 }
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 let mode='Ready',yaw=-.21,pitch=0,drag=null,lookX=0,lookY=0,waveEnd=0,last=0
 function resize(){
  const w=host.clientWidth,h=host.clientHeight
  if(!w||!h)return
  const span=Math.max(w<801&&h<400?6.55:8.2,7.6*h/w)
  Object.assign(camera,{left:-span*w/h/2,right:span*w/h/2,top:span/2,bottom:-span/2})
  camera.updateProjectionMatrix();renderer.setSize(w,h)
 }
 new ResizeObserver(resize).observe(host);resize()
 const wave=()=>{waveEnd=performance.now()+1800}
 canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,yaw,pitch]}
 canvas.onpointermove=e=>{
  lookX=e.offsetX/host.clientWidth-.5;lookY=e.offsetY/host.clientHeight-.5
  if(drag){yaw=drag[2]+(e.clientX-drag[0])*.011;pitch=T.MathUtils.clamp(drag[3]+(e.clientY-drag[1])*.006,-.58,.52)}
 }
 canvas.onpointerleave=()=>{lookX=lookY=0}
 canvas.onpointerup=e=>{if(drag&&Math.abs(e.clientX-drag[0])+Math.abs(e.clientY-drag[1])<6)wave();drag=null}
 canvas.onpointercancel=()=>drag=null
 renderer.setAnimationLoop(ms=>{
  if(document.hidden||ms-last<(reduced.matches?100:32))return
  last=ms
  const t=reduced.matches?0:ms*.001,active=['Speaking','Writing','Listening'].includes(mode),thinking=mode==='Thinking'
  const bob=Math.sin(t*2.1)
  bot.position.y=.07+bob*.087
  bot.rotation.y+=(yaw-bot.rotation.y)*.2;bot.rotation.x=pitch
  head.rotation.y=lookX*.44+(thinking?-.26:.035*Math.sin(t))
  head.rotation.x=lookY*.32+(mode==='Typing'?.14:thinking?-.12:.035*bob)
  head.rotation.z=.045*Math.sin(t*1.4)+(mode==='Listening'?.15:0)
  arms.forEach((a,i)=>{
   const target=i&&ms<waveEnd?2.33+.32*Math.sin(t*12):(i?1:-1)*(.36+.075*bob+(active?.35:0))
   a.rotation.z+=(target-a.rotation.z)*.17;a.rotation.x=-.26-.09*Math.sin(t*2+i)
  })
  for(const eye of eyes)eye.scale.y=t%4.15>4.02?.095:thinking?.68:1
  mouth.visible=mode==='Speaking';smile.visible=!mouth.visible
  mouth.scale.y=.045+.12*Math.abs(Math.sin(t*12))
  levels.forEach((b,i)=>b.scale.y=active?.45+Math.abs(Math.sin(t*10+i)):(thinking?.45+.64*Math.sin(t*5-i)**2:.44+.85*(1-Math.abs(2-i)/2)))
  props.forEach(({g,y,angle},i)=>{g.position.y=y+.1*Math.sin(t*1.6+i);g.rotation.z=angle+.05*Math.sin(t+i)})
  shadow.scale.x=1-.12*bob
  renderer.render(scene,camera)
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
 return {wave,reset(){yaw=-.21;pitch=0},set(v){mode=v},applyCue,loadPixal3D}
}
