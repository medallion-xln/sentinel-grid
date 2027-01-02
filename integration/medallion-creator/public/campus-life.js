import * as T from 'three'
import {advance,routes,carGap,blocksStep,conversationSpots} from './campus-traffic.js'

const inflate=async blob=>new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
// Decode the original skinned classroom cast from Week/stage.
export async function decodeActor(bytes){
 const buf=await inflate(new Blob([bytes]))
 const view=new DataView(buf), off=4+view.getUint32(0,true)
 const [bones,count]=JSON.parse(new TextDecoder().decode(buf.slice(4,off)))
 const stride=16,geo=new T.BufferGeometry()
 const pos=new Float32Array(count*3),nor=new Float32Array(count*3),col=new Float32Array(count*3),ix=new Uint16Array(count*4),weights=new Float32Array(count*4)
 for(let i=0;i<count;i++){
  let a=off+stride*i
  for(let k=0;k<3;k++){
   pos[3*i+k]=view.getInt16(a+k*2,true)/10000
   nor[3*i+k]=view.getInt8(a+6+k)/127
   col[3*i+k]=(view.getUint8(a+9+k)/255)**2.2
  }
  {
   ix[4*i]=view.getUint8(a+12);ix[4*i+1]=view.getUint8(a+13)
   weights[4*i]=view.getUint8(a+14)/255;weights[4*i+1]=1-weights[4*i]
  }
 }
 for(const [key,arr] of Object.entries({position:pos,normal:nor,color:col}))geo.setAttribute(key,new T.BufferAttribute(arr,3))
 geo.setIndex(new T.BufferAttribute(new Uint32Array(buf.slice(off+count*stride)),1))
 const mat=new T.MeshStandardMaterial({vertexColors:true,roughness:.78,side:T.DoubleSide})
 // Anchor the weave to the undeformed garment so it follows each joint.
 mat.onBeforeCompile=shader=>{
  shader.vertexShader='varying vec3 textilePoint;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n textilePoint=position;')
  shader.fragmentShader='varying vec3 textilePoint;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
   #include <color_fragment>
   vec2 thread=vec2(textilePoint.x+.71*textilePoint.z,textilePoint.y)*620.;
   float fabric=smoothstep(.12,.22,textilePoint.y)*(1.-smoothstep(1.21,1.33,textilePoint.y));
   float visibility=1.-smoothstep(1.,3.,length(fwidth(thread)));
   diffuseColor.rgb*=1.+fabric*visibility*.095*sin(thread.x)*sin(thread.y);
  `)
 }
 geo.setAttribute('skinIndex',new T.BufferAttribute(ix,4));geo.setAttribute('skinWeight',new T.BufferAttribute(weights,4))
 const obj=new T.SkinnedMesh(geo,mat), joints={}
 for(const [id,parent,x,y,z] of bones){
  const b=joints[id]=new T.Bone()
  b.name=id;b.position.set(x,y,z)
  if(parent)b.position.sub(joints[parent].getWorldPosition(new T.Vector3()))
  ;(joints[parent]||obj).add(b)
 }
 obj.receiveShadow=true;obj.bind(new T.Skeleton(Object.values(joints)));obj.frustumCulled=false;obj.joints=joints
 return obj
}

const ink=0x182637,chrome=0xc9d7dd
const paint=[0x117e87,0xb03138,0x284976,0xe8ac37,0xfff4e2,0x60707f]
function models(){
 const mats=new Map(),geometries=new Map()
 function mesh(parent,shape,color,x,y,z,w,h,d){
  if(!mats.has(color))mats.set(color,new T.MeshLambertMaterial({color}))
  if(!geometries.has(shape))geometries.set(shape,shape==='ball'?new T.SphereGeometry(1,12,8):shape==='tube'?new T.CylinderGeometry(1,1,1,12):shape==='rim'?new T.TorusGeometry(1,.069,6,22):new T.BoxGeometry())
  const o=new T.Mesh(geometries.get(shape),mats.get(color))
  o.position.set(x,y,z);o.scale.set(w,h,d);parent.add(o)
  return o
 }
 function rod(parent,color,a,b,r=.026){
  const delta=new T.Vector3().subVectors(b,a),mid=a.clone().lerp(b,.5)
  const o=mesh(parent,'tube',color,...mid.toArray(),r,delta.length(),r)
  o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize())
 }
 // One indexed shell plus four spinning wheels per car. Local +Z is forward.
 const fleet=new Map()
 const finishes=[
  ['Atlantic metallic',0x0b6979,.66],['Garnet gloss',0x9f1929,.83],
  ['Pearl ivory',0xf4efe4,.54],['Satin graphite',0x444e5c,.18],
  ['Champagne metallic',0xbda37c,.66],['Midnight gloss',0x132b55,.9],
  ['Silver metallic',0xa5b2bd,.67],['Copper satin',0xbb5727,.29]
 ]
 let carIndex=0
 function car(root){
  const id=carIndex++,variant=id%3,[name,base,shine]=finishes[id%finishes.length]
  const tall=variant===1,coupe=variant===2
  root.name='Campus car'
  root.userData.finish=name
  root.userData.bodyStyle=['sedan','crossover','coupe'][variant]
  if(!fleet.has(variant))fleet.set(variant,coachwork(tall,coupe))
  const {shell,wheel}=fleet.get(variant)
  const key='auto'+name
  if(!mats.has(key)){
   const m=new T.MeshPhongMaterial({vertexColors:true,shininess:24+shine*96,specular:0x303438,side:T.DoubleSide})
   m.onBeforeCompile=shader=>{
    shader.uniforms.enamel={value:new T.Color(base)}
    shader.uniforms.polish={value:shine}
    shader.vertexShader='attribute float surface;varying float part;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\npart=surface;')
    shader.fragmentShader='uniform vec3 enamel;uniform float polish;varying float part;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
     #include <color_fragment>
     if(part>.5&&part<1.5)diffuseColor.rgb=enamel;
    `).replace('#include <opaque_fragment>',`
     if(part>.5&&part<2.5){
      vec3 view=normalize(vViewPosition);
      vec3 ray=inverseTransformDirection(reflect(-view,normal),viewMatrix);
      float grazing=pow(1.-max(0.,dot(normal,view)),3.);
      float gloss=part>1.5?.95:polish;
      float band=smoothstep(-.08,.22,ray.y);
      vec3 sky=mix(vec3(.042,.052,.062),vec3(.82,.92,1.),band);
      sky=mix(sky,vec3(.16,.34,.57),smoothstep(.18,.88,ray.y));
      sky*=clamp(length(reflectedLight.indirectDiffuse)/max(.001,length(diffuseColor.rgb))*1.65,.09,1.);
      float fresnel=part>1.5?.33+.4*grazing:.035+.26*grazing+.11*band;
      if(part>1.5){
       // Angular bands from the skyline, with a darker tint along the roof.
       float az=atan(ray.x,ray.z);
       float skyline=.16+.09*sin(az*14.)+.045*sin(az*36.);
       float trees=1.-smoothstep(skyline-.025,skyline+.025,ray.y);
       sky*=mix(vec3(1.),vec3(.27,.36,.39),trees);
       sky*=.48+.48*smoothstep(.30,.72,ray.y);
       sky*=1.-.24*smoothstep(.86,.94,sin(az*22.+ray.y*7.));
       fresnel+=.12;
      }
      outgoingLight=mix(outgoingLight,sky,gloss*fresnel);
     }
     if(part>2.5)outgoingLight+=diffuseColor.rgb*.95;
     #include <opaque_fragment>
    `)
   }
   mats.set(key,m)
  }
  const body=new T.Mesh(shell,mats.get(key));body.receiveShadow=true;root.add(body)
  if(!mats.has('wheel'))mats.set('wheel',new T.MeshPhongMaterial({vertexColors:true,side:T.DoubleSide,shininess:28,specular:0x151515}))
  const wheels=[]
  for(const s of [-1,1])for(const z of [-1.29,1.29]){
   const w=new T.Mesh(wheel,mats.get('wheel'))
   w.position.set(.84*s,.32,z);root.add(w);wheels.push(w)
  }
  return wheels
 }
 function coachwork(tall,coupe){
  const positions=[],colors=[],parts=[],indices=[],color=new T.Color()
  const dark=0x151d27,metal=0xc4d0d8,glass=0x142739
  function point(p,c,part){
   positions.push(...p);colors.push(...color.setHex(c).toArray());parts.push(part)
   return parts.length-1
  }
  function quad(a,b,c,d,tint=0xffffff,part=1){
   const i=parts.length
   for(const p of [a,b,c,d])point(p,tint,part)
   indices.push(i,i+1,i+2,i,i+2,i+3)
  }
  function bake(){
   const g=new T.BufferGeometry()
   for(const [k,a,n] of [['position',positions,3],['color',colors,3],['surface',parts,1]])g.setAttribute(k,new T.Float32BufferAttribute(a,n))
   g.setIndex(indices);g.computeVertexNormals()
   positions.length=colors.length=indices.length=parts.length=0
   return g
  }
  function block(x,y,z,w,h,d,c=0xffffff,part=1,angle=0){
   const v=[],cs=Math.cos(angle),sn=Math.sin(angle)
   for(const i of [-1,1])for(const j of [-1,1])for(const k of [-1,1])
    v.push([x+i*w/2,y+(cs*j*h-sn*k*d)/2,z+(sn*j*h+cs*k*d)/2])
   for(const [a,b,c1,d1] of [[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]])quad(v[a],v[b],v[c1],v[d1],c,part)
  }
  // Cross sections trace the sill, shoulder, bonnet and rounded nose.
  const high=tall?.12:coupe?-.045:0
  const rows=[]
  for(const z of [-2.04,-2,-1.91,-1.77,...[-1.29,1.29].flatMap(z=>Array.from({length:15},(_,i)=>z-.392*Math.cos(i*Math.PI/14))),-.68,0,.66,1.76,1.88,1.99,2.04].sort((a,b)=>a-b)){
   const end=Math.max(0,(Math.abs(z)-1.75)/.29),w=.91-.135*end**2
   const arch=Math.abs(Math.abs(z)-1.29)
   const sill=arch<=.393?.315+Math.sqrt(Math.max(0,.392**2-arch**2)):.205
   const h=.91+high-.12*end**2-.079*Math.max(0,z-.8)
   const side=[[w-.065,sill],[w,sill+.035],[w+.012,Math.max(sill+.04,h-.155)],[w-.017,h-.055],[w-.075,h-.008],[w-.20,h+.02]]
   const ring=[...side,...side.slice().reverse().map(([x,y])=>[-x,y])]
   rows.push(ring.map(([x,y])=>point([x,y,z],0xffffff,1)))
  }
  for(let r=1;r<rows.length;r++)for(let i=0;i<12;i++){
   const j=(i+1)%12,a=rows[r-1],b=rows[r]
   indices.push(a[i],a[j],b[j],a[i],b[j],b[i])
  }
  for(const row of [rows[0],rows.at(-1)])for(let i=1;i<11;i++)indices.push(row[0],row[i],row[i+1])
  const low=.9+high,top=tall?1.61:coupe?1.32:1.45
  const rear=tall?-1.78:-1.56,back=tall?-1.41:coupe?-.63:-.86,front=coupe?.18:.31
  for(const s of [-1,1]){
   const A=[s*.823,low-.015,rear],B=[s*.67,top,back],C=[s*.67,top,front],D=[s*.823,low-.015,1.09]
   quad(A,B,C,D,glass,2)
   const at=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t)
   for(const [a,b,w] of [[A,B,.17],[D,C,.065],[at(A,D,.49),at(B,C,.53),.085],[A,D,.036]]){
    const strip=(p,k)=>[p[0]+s*.009,p[1]+(a===A&&b===D?k*w:0),p[2]+(b===D?0:k*w)]
    quad(strip(a,-.5),strip(a,.5),strip(b,.5),strip(b,-.5),b===D?metal:dark,b===D?0:a===A?1:0)
   }
   for(const z of coupe?[-.68,.81]:[-.83,-.10,.81]){
    const x=s*.924
    quad([x,.304,z-.008],[x,.304,z+.008],[x,low-.157,z+.008],[x,low-.157,z-.008],0x29333b,0)
    quad([x,low-.157,z-.008],[x,low-.157,z+.008],[s*.889,low-.044,z+.008],[s*.889,low-.044,z-.008],0x29333b,0)
   }
   block(s*.919,.312,0,.01,.012,1.75,0x696e77,0)
   block(s*.945,low+.085,.78,.215,.099,.16,dark,0)
   block(s*.945,low+.123,.78,.21,.065,.16)
   block(s*.88,.25,0,.065,.085,1.78,dark,0)
   for(const z of coupe?[-.47]:[-.72,-.02])block(s*.922,low-.135,z,.024,.031,.18,metal,0)
   for(const z of [-1.29,1.29])block(s*.73,.47,z,.12,.47,.74,dark,0)
   if(tall)block(s*.56,top+.052,-.55,.045,.044,1.56,dark,0)
   for(const end of [-1,1]){
    const frontEnd=end>0
    const h=low-.229,tip=coupe?.068:tall?-.009:.026
    const lamp=(left,right,y,depth,thick,c,part)=>{
     const at=(u,k)=>[s*u,h+y+tip*(u-.4)/.37+k*thick,end*(2.04+depth-.019*(u-.4))]
     quad(at(left,0),at(right,0),at(right,1),at(left,1),c,part)
    }
    lamp(.374,.765,-.077,.011,.138,dark,0)
    lamp(.395,.753,.013,.017,.023,frontEnd?0xd7f4ff:0xff1711,3)
    lamp(.717,.752,-.047,.019,.073,frontEnd?0xffaa30:0xff1005,3)
    for(const u of [.423,.514,.605])lamp(u,u+.068,-.043,.02,.037,frontEnd?0xb3dcff:0xd40a0a,3)
    block(s*.605,.371,end*2.047,.217,.105,.024,dark,0)
    block(s*.605,.362,end*2.064,.157,.016,.01,frontEnd?chrome:0xa30d18,0)
   }
  }
  for(const [z,y,w,z2,y2,w2] of [[rear,low-.015,.823,back,top,.67],[front,top,.67,1.09,low-.015,.823]])
   quad([-w,y,z],[w,y,z],[w2,y2,z2],[-w2,y2,z2],glass,2)
  block(0,top,(front+back)/2,1.36,.059,front-back+.056)
  const grilleTop=tall?.798:coupe?.49:.636
  const grilleWidth=tall?.34:coupe?.49:.40
  quad([-.445,.287,2.055],[.445,.287,2.055],[grilleWidth,grilleTop,2.055],[-grilleWidth,grilleTop,2.055],dark,0)
  for(let y=.32;y<grilleTop-.01;y+=.051){
   const span=.445+(grilleWidth-.445)*(y-.287)/(grilleTop-.287)
   block(0,y,2.064,span*2-.03,.012,.01,0x555e66,0)
  }
  block(0,grilleTop,2.067,grilleWidth*2,.021,.012,metal,0)
  block(0,low-.21,2.079,.069,.069,.017,metal,0)
  block(0,.406,2.08,.379,.105,.015,0xd9e0e4,0)
  block(0,.408,2.09,.235,.032,.01,0x414852,0)
  block(0,low-.218,-2.056,.765,.029,.016,0x921717,0)
  block(0,.496,-2.046,.45,.143,.025,0xe4dfcb,0)
  for(const s of [-1,1])block(0,.228,s*2,1.56,.084,.122,dark,0)
  const shell=bake()
  const circle=(x,r,a)=>[x,r*Math.sin(a),r*Math.cos(a)]
  for(let i=0;i<24;i++){
   const a=i*Math.PI/12,b=a+Math.PI/12
   for(const s of [-1,1]){
    for(const [x,r,y,u,c] of [[0,.32,.078,.32,0x18191e],[.078,.32,.105,.293,0x24262b],[.105,.293,.11,.222,0x14151a],[.11,.222,.113,.198,metal],[.113,.198,.095,.001,0x30343c]])
     quad(circle(x*s,r,a),circle(x*s,r,b),circle(y*s,u,b),circle(y*s,u,a),c,0)
   }
  }
  for(const s of [-1,1])for(let i=0;i<5;i++){
   const a=i*Math.PI*.4
   block(.114*s,.107*Math.sin(a),.107*Math.cos(a),.014,.036,.195,metal,0,-a)
  }
  return {shell,wheel:bake()}
 }
 function bike(root,color){
  const wheels=[]
  for(const s of [-1,1]){
   const wheel=new T.Group()
   wheel.position.set(0,.34,.55*s);root.add(wheel);wheels.push(wheel)
   mesh(wheel,'rim',ink,0,0,0,.32,.32,.32).rotation.y=Math.PI/2
   for(let j=0;j<6;j++)mesh(wheel,'box',chrome,0,0,0,.011,.64,.011).rotation.x=j*Math.PI/6
  }
  const v=(y,z,x=0)=>new T.Vector3(x,y,z)
  const rear=v(.34,-.55),seat=v(.87,-.15),crank=v(.32,0),fork=v(.84,.38)
  for(const [a,b] of [[seat,rear],[crank,rear],[seat,crank],[fork,seat],[fork,crank],[v(.34,.55),v(1.05,.34)]])rod(root,color,a,b)
  rod(root,ink,v(1.05,.34,-.28),v(1.05,.34,.28))
  mesh(root,'ball',ink,0,.88,-.15,.115,.045,.17)
  return wheels
 }
 return {mesh,bike,car}
}

// Inverse kinematics in each rider's sagittal plane. Aim the shoe at
// the revolving pedal using the leg lengths from that student's rig.
export function pedal(actor,phase){
 const j=actor.joints
 actor.position.z=-.15
 actor.position.y=.94-j.Pelvis.position.y
 j.Chest.rotation.x=.32+.021*Math.cos(phase*2)
 j.Chest.rotation.z=.044*Math.sin(phase)
 j.Head.rotation.x=-.26
 j.Head.rotation.y=.09*Math.sin(phase*.46)
 for(const s of [-1,1]){
  const hip=j['Thigh'+s],knee=j['Shin'+s],foot=j['Foot'+s]
  const a=-knee.position.y,b=-foot.position.y
  const y=.94-.4-.145*s*Math.sin(phase),z=.15+.145*s*Math.cos(phase)
  const d=Math.min(a+b,Math.hypot(y,z)),acos=n=>Math.acos(T.MathUtils.clamp(n,-1,1))
  hip.rotation.x=-Math.atan2(z,y)-acos((a*a+d*d-b*b)/(2*a*d))
  knee.rotation.x=Math.PI-acos((a*a+b*b-d*d)/(2*a*b))
  foot.rotation.x=-hip.rotation.x-knee.rotation.x
  j['Arm'+s].rotation.x=-.85;j['Fore'+s].rotation.x=-.5
 }
}
export function stride(actor,phase,weight,time,talking){
 const j=actor.joints,w=Math.min(1,Math.max(0,weight)),idle=1-w
 const sway=Math.cos(phase)*w,turn=Math.sin(phase)*w
 const beat=time+actor.id*1.37,settle=Math.sin(beat*1.1)*idle
 const roll=.047*sway+.024*settle
 const gesture=talking?.5+.21*Math.sin(beat*3.4):0
 // Shift onto the supporting leg, counter-rotate at the ribs, keep eyes level.
 actor.position.x=.038*sway+.018*settle
 actor.position.y=-.068*turn*turn-.007*idle
 j.Pelvis.rotation.set(0,-.105*turn,roll)
 j.Chest.rotation.set(.07*w+.013*Math.sin(beat*2.4),.235*turn+.055*settle,-1.55*roll)
 j.Head.rotation.set(-.045*w+(talking?.08:.024)*Math.sin(beat*2.2),-.106*turn+.12*Math.sin(beat*.81),.46*roll)
 for(const s of [-1,1]){
  const swing=s*turn,reach=.298*swing
  const lift=.135*w*Math.max(0,s*Math.cos(phase))**2
  const knee=j['Shin'+s],ankle=j['Foot'+s]
  const a=-knee.position.y,b=-ankle.position.y
  const drop=a+b+actor.position.y-lift+s*.075*roll
  const d=Math.min(a+b,Math.hypot(drop,reach))
  const bend=Math.acos(T.MathUtils.clamp((a*a+d*d-b*b)/(2*a*d),-1,1))
  const thigh=j['Thigh'+s]
  thigh.rotation.set(-Math.atan2(reach,drop)-bend,.08*turn,-roll*1.35)
  knee.rotation.x=Math.PI-Math.acos(T.MathUtils.clamp((a*a+b*b-d*d)/(2*a*b),-1,1))
  ankle.rotation.x=-thigh.rotation.x-knee.rotation.x+.12*swing
  const wave=s===1?gesture:0
  j['Arm'+s].rotation.set(.39*swing-.07-wave,.05*sway,s*(.09+.035*sway))
  j['Fore'+s].rotation.x=-.16-.2*Math.max(0,-swing)-wave*1.2
  if(j['Hand'+s])j['Hand'+s].rotation.z=s*(.06*sway+.15*wave)
 }
}

export async function readCast(signal){
 const response=await fetch(new URL('./students.bin',import.meta.url),{signal})
 if(!response.ok)throw Error('Missing campus cast')
 const buffer=await response.arrayBuffer(),view=new DataView(buffer),cast=[]
 for(let at=0;at<buffer.byteLength;){
  const len=view.getUint32(at,true);at+=4
  cast.push(new Uint8Array(buffer,at,len));at+=len
 }
 return cast
}

export async function campusLife(town,decode,surfaceY=null){
 const cast=await readCast()
 const reduce=matchMedia('(prefers-reduced-motion: reduce)')
 const agents=routes(),groups=[],people=[],{mesh,bike,car}=models()
 let serial=0
 const person=async()=>{
  const obj=await decode(cast[serial++%cast.length])
  people.push(obj)
  return obj
 }
 function makeGroup(kind){
  const root=new T.Group()
  root.name='Campus '+kind;town.add(root)
  const size=kind==='car'?[1,.04,2.1]:kind==='bike'?[.21,.025,.89]:[.31,.02,.22]
  const shade=mesh(root,'ball',0x232435,0,.009,0,...size)
  shade.material.transparent=true;shade.material.opacity=.28;shade.material.depthWrite=false
  return root
 }
 for(const [i,a] of agents.entries()){
  const root=a.root=makeGroup(a.kind)
  if(a.kind!=='car'){
   a.actor=await person()
   root.add(a.actor)
  }
  const color=paint[i%paint.length]
  a.wheels=a.kind==='bike'?bike(root,color):a.kind==='car'?car(root):[]
 }
 for(const {x,z,s} of conversationSpots(agents)){
  const actor=await person(),root=makeGroup('conversation')
  root.add(actor);root.position.set(x,surfaceY?surfaceY(x,z):.035,z)
  root.rotation.y=-s*Math.PI/2-.25
  groups.push({root,actor,s})
 }
 const bodies=[...agents,...groups]
 const cars=agents.filter(a=>a.kind==='car')
 // Cache the driving lanes so recovery never places Celeste in the other lane.
 const lanes=new Set(),cell=(x,z)=>Math.round(x)*1024+Math.round(z)
 for(const path of new Set(cars.map(a=>a.path))){
  for(const p of path.points)lanes.add(cell(p.x,p.z))
 }
 let last,clock=0,hit=false
 return {
  blocks(x,y,z,fromX,fromZ){
   for(const body of bodies){
    if(!blocksStep(body,x,y,z,fromX,fromZ))continue
    if(body.kind==='car'&&body.pace>1.5)hit=true
    return true
   }
   return false
  },
  offRoad(x,z){
   for(let i=-3;i<=3;i++)for(let j=-3;j<=3;j++)if(lanes.has(cell(x+i,z+j)))return false
   return true
  },
  impact(x,y,z){
   const contact=hit||cars.some(a=>a.pace>1.5&&carGap(a.root,x,y,z)<=0)
   hit=false
   return contact
  },
  tick(t,x,z){
   const dt=last===undefined?0:Math.min(.1,Math.max(0,t-last))
   last=t;clock+=dt
   const poseTime=reduce.matches?0:clock
   advance(agents,x,z,dt)
   for(const a of agents){
    const {pose:p,root,kind,distance}=a
    root.visible=Math.hypot(x-p.x,z-p.z)<(kind==='car'?63:36)
    if(!root.visible)continue
    const street=kind!=='walk'&&(Math.abs(p.x)>45||p.z>44||p.z< -34)
    const crossing=(Math.abs(p.z-49)<4.5&&[0,-81,-83,-32,83].some(cx=>Math.abs(cx-p.x)<2.5))||
     (Math.abs(p.z+39)<4.5&&Math.abs(p.x)<2.5)||(Math.abs(p.z-105)<4.5&&Math.abs(p.x)<2.5)
    const fallbackY=street?(crossing?.095:-.068):.055
    const groundY=surfaceY&&kind==='walk'?surfaceY(p.x,p.z):fallbackY
    root.position.set(p.x,groundY,p.z)
    root.rotation.y=p.yaw
    for(const w of a.wheels)w.rotation.x=distance/.32
    if(kind==='bike')pedal(a.actor,distance*1.65)
    if(kind==='walk')stride(a.actor,distance*4.95,a.pace/a.speed,poseTime,false)
   }
   for(const {root,actor,s} of groups){
    root.visible=Math.hypot(x-root.position.x,z-root.position.z)<30
    if(root.visible)stride(actor,0,0,poseTime+root.position.z,Math.sin(poseTime*1.3+root.position.z)*s>0)
   }
  },
  dispose(){for(const o of people)o.skeleton.dispose()}
 }
}
