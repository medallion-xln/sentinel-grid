import {sculpt,scenery} from './sculpt.js'
import {attachWorldEditor} from './world-editor.js'
import * as T from 'three'

// The performance camera shares the director's framing, including the chat inset.
export const ensembleHomes=[[0,.2],[-3.35,2.42],[3.35,2.42],[-3.35,-2.02],[3.35,-2.02]]
export async function createSet(plan,design,motion,ensemble){
 const {place,light,density,layout}=plan
 if(!place||place==='studio')return null
 const custom=!['campus','forest','desert','ocean','space'].includes(place)
 const scene=new T.Scene(),lens=new T.PerspectiveCamera(45,1,.1,105)
 const night=light==='night'||place==='space',gold=light==='sunset',sea=place==='ocean'
 const clock={value:0}
 scene.userData.cinema={water:sea,cavern:layout==='cavern',clock}
 const garden=/\b(garden|orchard|greenhouse)\b/i.test(place)&&layout==='outdoors'
 const sky=night?0x142149:sea?0x10638b:gold?0xffad80:custom&&/^#[a-f0-9]{6}$/i.test(plan.sky)?plan.sky:0x96d4f6
 scene.background=new T.Color(sky)
 scene.fog=new T.Fog(sky,19,night?52:61)
 const hemi=new T.HemisphereLight(night?0xb1ccff:0xfffafa,0xa1bade,1.55)
 scene.add(hemi)
 const sun=new T.DirectionalLight(gold?0xffcb91:0xfff6e7,2)
 sun.position.set(-6,9,6);scene.add(sun)
 const rim=new T.DirectionalLight(plan.rim??0x87eaff,2.5)
 rim.position.set(3,5,-6);scene.add(rim)
 // A submerged horizon with a warm disc and shafts of scattered light.
 if(sea&&gold){
  const water=new T.ShaderMaterial({side:T.BackSide,depthWrite:false,
   vertexShader:`varying vec3 dir;
   void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
   fragmentShader:`varying vec3 dir;
   void main(){
    vec3 d=normalize(dir);
    float h=d.y+.08;
    vec3 ocean=mix(vec3(.003,.045,.13),vec3(.012,.32,.43),smoothstep(-.18,.18,h));
    vec3 dusk=mix(vec3(1.,.43,.18),vec3(.36,.12,.27),smoothstep(.2,.53,h));
    vec3 c=mix(ocean,dusk,smoothstep(.06,.24,h));
    float r=distance(d,normalize(vec3(-.28,.145,-1.)));
    float x=(d.x+.28)/max(.05,.27-h);
    float beam=pow(.5+.5*sin(14.*x+sin(5.*x)),4.)*.12;
    c+=vec3(1.,.63,.26)*((1.-smoothstep(.042,.045,r))*2.+.54*exp(-6.*r)+beam*smoothstep(-.13,.16,h)*(1.-smoothstep(.13,.23,h)));
    gl_FragColor=vec4(c,1.);
    #include <colorspace_fragment>
   }`})
  const dome=new T.Mesh(new T.SphereGeometry(65,48,24),water)
  dome.renderOrder=-10
  scene.add(dome)
 }
 const barriers=[]
 const floor=-3.65,n=4+T.MathUtils.clamp(Number(density)||5,1,9)
 const box=new T.BoxGeometry(),rock=new T.IcosahedronGeometry(.5,1)
 function add(g,color,x,y,z,w,h,d){
  const m=new T.Mesh(g,new T.MeshStandardMaterial({color,flatShading:true}))
  if(g===rock||w>=60&&d>1||layout==='cavern'&&g.type==='ConeGeometry')m.userData.terrain=true
  m.position.set(x,y,z);m.scale.set(w,h,d);scene.add(m);return m
 }
 let breeze,source=place
 const drift=[]
 // Continue the set beyond the initial shot, outside the player's travel range.
 // Batch by shape so turning around does not add a draw call per tree or star.
 const dressing=new Map(),pose=new T.Object3D()
 function scatter(shape,color,x,y,z,w,h,d,tilt=0,angle=0){
  pose.position.set(x,y,z);pose.scale.set(w,h,d);pose.rotation.set(0,angle,tilt);pose.updateMatrix()
  if(!dressing.has(shape))dressing.set(shape,[])
  dressing.get(shape).push([pose.matrix.clone(),new T.Color(color)])
 }
 const woods=garden||place==='forest',outer=sea||layout==='shore'
 const descriptionText=plan.description||''
 const snowy=/snow|pine/i.test(descriptionText)
 const room=layout==='room'||layout==='arcade'
 const space=place==='space'
 if(woods||outer||place==='desert'||space||layout==='cavern'||room){
  for(let i=0;i<76;i++){
   const a=i*2.39996,r=19+11*Math.sin(i*71)**2,x=r*Math.sin(a),z=r*Math.cos(a),h=4+Math.sin(i*17)**2*7
   if(space){
    if(i%3===0)scatter('stone',0x67678c,x,Math.sin(i*23)*9,z,h*.43,h*.28,h*.38,a)
   }else if(room){
    if(i>=24)continue
    for(const j of [-1,1]){
     const dx=18*j
     scatter('box',0x394563,dx,floor+4,i*1.5-15,.45,9,1.55)
     scatter('box',0xffcb79,dx*.98,floor+6,i*1.5-15,.22,.12,1.56)
    }
    scatter('box',0x4f5872,i*1.5-17,floor+4,18,1.6,9,.47)
   }else if(woods){
    scatter('pole',0x654134,x,floor+h*.36,z,.63,h*.74,.63)
    for(let j=0;j<3;j++){
     const width=5.1-j*1.23
     scatter(snowy?'pine':'stone',snowy&&j>0?0xe7f5ff:[0x24564e,0x387759,0x73a555][j],x,floor+h*.56+j*1.66,z,width,4.4,width)
    }
    scatter('stone',i%2?0x56903e:0x73993c,x,floor+.38,z,4,2.1,3)
   }else if(outer){
    scatter('stone',0x235578,x,floor,z,5,h*.62,4)
    for(let j=-2;j<=2;j++)scatter('pole',i%2?0xff795f:0x47c9b4,x+j*.36,floor+h*.32,z,.32,h*.37,.32,j*.36)
   }else{
    const cave=layout==='cavern'
    scatter('stone',cave?0x4d4462:0xaf5340,x,floor,z,7,h,6)
    scatter('stone',cave?0x7769bb:0xe6a45d,x,floor+h*.28,z,5,h*.65,4,a*.1)
    if(cave)scatter('gem',i%2?0x6ee5ff:0xc479ff,x*.85,floor+1,z*.85,1.6,h*.57,1.6,.4*Math.sin(i))
   }
  }
 }
 if(room){
  // Continue the wall detailing where the original front-facing set ends.
  for(const k of [-1,1])for(let i=0;i<6;i++){
   const z=-10+i*4.8,x=k*17.62
   const shop=layout==='arcade'
   scatter('box',shop?0x17324a:0x344864,x,floor+3,z,.24,5.6,4.6)
   scatter('box',shop?0x366882:0x566b86,x-k*.16,floor+3,z,.1,4.9,4.1)
   for(const y of [.35,5.6])scatter('box',0xecc98c,x-k*.26,floor+y,z,.16,.12,4.6)
   if(shop){
    for(let j=-3;j<=3;j++)scatter('box',j%2?0xe4e1ce:0x249086,x-k*.56,floor+5.32,z+j*.62,.99,.45,.62)
    for(let j=0;j<3;j++)scatter('box',0x27364b,x-k*.29,floor+2.9,z+(j-1)*1.24,.15,4.5,.08)
   }else{
    scatter('box',0xf4cf88,x-k*.34,floor+3.35,z,.13,2.25,2.9)
    scatter('box',0x183657,x-k*.44,floor+3.35,z,.12,2,2.65)
    scatter('globe',i%2?0xf39b6c:0xffd586,x-k*.53,floor+3.68,z-.55,.08,.58,.58)
    for(let j=0;j<3;j++)scatter('stone',[0x638fac,0x498b83,0x32576b][j],x-k*.6-j*k*.06,floor+2.85,z+(j-1)*.64,.08,1.2,1.41)
   }
  }
 }
 if(space||night&&!room&&layout!=='cavern'){
  for(let i=0;i<600;i++){
   const a=i*2.39996,k=space?i/300-1:i/600,r=42*Math.sqrt(1-k*k),w=i%17?.062:.16
   scatter('star',i%9?0xd8ebff:0xffdd95,r*Math.sin(a),42*k,r*Math.cos(a),w,w,w)
  }
  if(space){
   const blue=/blue planet/i.test(descriptionText)
   scatter('globe',blue?0x2577cf:0xa182ce,11,5,-24,10,10,10)
   for(let i=0;i<96;i++){
    const a=i*Math.PI/48
    scatter('star',0xffddb0,11+7*Math.cos(a),5+1.6*Math.cos(a),-24+7*Math.sin(a),.31,.1,.31)
   }
  }
 }
 if(/arch|gate/i.test(descriptionText)&&!plan.objects?.some(o=>o.kind==='arch')){
  const c=sea?0x68ada8:/rose/i.test(descriptionText)?0xc76c74:0xb47942
  for(let i=0;i<=18;i++){
   const a=i*Math.PI/18
   scatter('box',i%3?c:0xe2c28b,3.15*Math.cos(a),floor+3+3.15*Math.sin(a),-9,.65,.73,.9,a)
  }
  for(const k of [-1,1])for(let i=0;i<5;i++)scatter('box',c,k*3.15,floor+.31+i*.61,-9,.78,.6,.94)
 }
 for(const [kind,items] of dressing){
  const geometry=kind==='pole'?new T.CylinderGeometry(.33,.55,1,8):kind==='pine'?new T.ConeGeometry(.5,1,9):kind==='gem'?new T.OctahedronGeometry(.5):kind==='globe'?new T.SphereGeometry(.5,36,24):kind==='stone'?rock:box
  const batch=new T.InstancedMesh(geometry,kind==='star'?new T.MeshBasicMaterial({fog:false}):new T.MeshStandardMaterial({roughness:.8}),items.length)
  if(woods&&['pole','stone','pine'].includes(kind))batch.userData.finishKind=kind==='pole'?'wood':'foliage'
  if(!space&&kind!=='star')batch.receiveShadow=true
  items.forEach(([matrix,color],i)=>{batch.setMatrixAt(i,matrix);batch.setColorAt(i,color)})
  scene.add(batch)
 }

 // Model-directed layout. Each item has a local origin on the floor.
 function compose(){
  const tint=(v,fallback)=>/^#[a-f0-9]{6}$/i.test(v)?v:fallback
  const wall=tint(plan.wall,0x66839d),ground=tint(plan.ground,0x84766c)
  const inside=['room','arcade'].includes(layout)
  add(box,ground,0,floor-.25,-12,140,.5,64)
  if(inside){
   add(box,wall,0,floor+8,-13,60,16,.4)
   add(box,0xe2dbce,0,floor+.2,-12.7,60,.4,.3)
   for(const k of [-1,1])add(box,wall,k*18,floor+8,-4,.5,16,18)
   for(let i=-9;i<=9;i++){
    add(box,0x999399,i*3,floor+.005,-2,.02,.01,22)
    add(box,0x999399,0,floor+.005,i*3,50,.01,.02)
   }
   if(layout==='arcade'){
    for(let i=-3;i<=3;i++){
     add(box,0x294860,i*5,floor+3,-12.6,4.8,6,.2)
     add(box,0xffe4a6,i*5,floor+6,-12.4,4.8,.34,.35)
     add(box,0xd7e8ec,i*5-2.4,floor+5,-12.3,.4,10,.5)
     add(box,0x497591,i*5,floor+9,-12.6,4.8,4,.2)
    }
    add(box,0xf1eee7,0,floor+7,-12,40,.45,2)
   }
  }
  if(layout==='shore'){
   add(box,0x268dab,0,floor+.03,-22,120,.045,36)
   for(let i=0;i<7;i++)add(box,0xa5e1e6,Math.sin(i*7)*11,floor+.07,-4.2-i*1.2,5,.02,.1)
  }
  if(layout==='cavern'||layout==='shore'){
   for(let i=0;i<32;i++){
    const angle=i*.1,cliff=layout==='cavern'
    const h=cliff?16:4+9*Math.abs(Math.cos(angle))
    add(rock,wall,Math.cos(angle)*18,floor+h*.33,-4-Math.sin(angle)*14,6,h,7).rotation.y=i
    if(cliff)add(new T.ConeGeometry(.5,1,7),wall,Math.cos(angle)*14,floor+11,-5-Math.sin(angle)*10,1.3,4+4*Math.sin(i)**2,1.3).rotation.x=Math.PI
   }
   if(layout==='cavern')add(rock,wall,0,floor+15,-8,54,8,45)
  }
  const pieces=Array.isArray(plan.objects)?plan.objects.slice(0,7):[]
  // Keep the central sightline clear for the performer.
  const hero=pieces.findIndex(p=>p.size==='large')
  if(hero>=0)pieces.unshift(...pieces.splice(hero,1))
  if(Array.isArray(plan.landmark)&&plan.landmark.length){
   const left=pieces.length>1?-Math.min(13,3*(pieces.length-1)):-7
   if(pieces.length>1)pieces[0]={kind:'landmark'}
   for(const piece of plan.landmark.slice(0,8)){
    if(!Array.isArray(piece)||piece.length!==9||!piece.slice(2).every(Number.isFinite))continue
    const [type,col,x,y,z,w,h,d,angle]=piece
    const g=type==='sphere'?rock:type==='cylinder'?new T.CylinderGeometry(.5,.5,1,20):type==='cone'?new T.ConeGeometry(.5,1,16):box
    add(g,tint(col,wall),left+x,y+floor,z-7,w,h,d).rotation.z=angle*Math.PI/180
   }
  }
  pieces.forEach(({kind,color,size},i)=>{
   const s=size==='large'?1.25:size==='small'?.75:1
   const x=(i-(pieces.length-1)/2)*Math.min(6,26/Math.max(1,pieces.length-1)),z=-10+Math.abs(x)*.27
   if(kind!=='landmark')barriers.push({x,z,radius:1.45*s,h:2.6*s})
   const c=tint(color,0x57b8af),wood=0x795645,white=0xfff5de,glass=0x78bada
   const shape=(g,col,a,y,b,w,h,d)=>add(g,col,x+a*s,floor+y*s,z+b*s,w*s,h*s,d*s)
   const block=(...args)=>shape(box,...args),stone=(...args)=>shape(rock,...args)
   const pole=(a,y,h,w,col)=>shape(new T.CylinderGeometry(.5,.5,1,16),col,a,y,0,w,h,w)
   switch(kind){
    case 'landmark':break
    case 'bed':case 'sofa':
     block(wood,0,.5,0,4,1,2.8);block(c,0,1.2,0,4,.65,2.9)
     block(c,0,1.6,-1.3,4,2.1,.4)
     for(const k of [-1,1])stone(white,k*.96,1.8,-.75,1.7,.6,.9)
     if(kind==='bed')block(white,0,1.54,.55,4.05,.15,1.65)
     else for(const k of [-1,1])block(c,k*1.9,1.3,0,.5,1.6,3)
     break
    case 'lamp':
     pole(0,2,4,.13,wood);pole(0,.1,.2,1.2,wood)
     shape(new T.CylinderGeometry(.55,1,1.3,18),c,0,4,0,1,1,1).material.emissive.setHex(0x695129)
     break
    case 'shelf':
     block(wood,0,2.5,-.35,3,5,.26)
     for(let j=0;j<5;j++){
      block(wood,0,j+.15,0,3,.16,1)
      for(let k=-3;k<=3;k++)block([c,white,0x944b45,glass][(j+k+4)%4],k*.38,j+.55,0,.3,.63,.65)
     }
     break
    case 'window':case 'doorway':case 'shop':case 'house':
     block(kind==='house'?c:wood,0,2.6,0,4,5.2,1)
     block(kind==='doorway'?c:glass,0,2.6,.52,3.5,4.8,.1)
     block(white,0,2.6,.6,.11,5,.13)
     block(white,0,3.4,.6,3.8,.12,.13)
     if(kind==='shop')for(let j=-4;j<=4;j++)block(j%2?c:white,j*.46,4.67,1,.46,.48,1.4).rotation.x=.26
     if(kind==='house')shape(new T.ConeGeometry(3.45,2.3,4),0x924934,0,6.3,0,1,1,1).rotation.y=.785
     break
    case 'tree':case 'plant':
     pole(0,1.8,3.6,.48,wood)
     for(let j=-1;j<=1;j++)stone(c,j,4.1-j*j,0,2,kind==='tree'?4:2,2).rotation.z=-j*.45
     break
    case 'arch':case 'pillar':
     if(kind==='arch'){for(const k of [-1,1])pole(1.6*k,2,4,.55,c);shape(new T.TorusGeometry(1.6,.28,8,24,Math.PI),c,0,4,0,1,1,1)}
     else{pole(0,3,6,.8,c);for(const y of [.2,6])pole(0,y,.4,1.3,white)}
     break
    case 'boat':stone(c,0,.44,0,4,1.2,2);pole(0,2,4,.1,wood);block(white,.7,2.5,0,1.4,2,.1);break
    case 'tower':case 'spire':
     pole(0,3,6,2,c);shape(new T.ConeGeometry(1.4,3,10),wood,0,7.5,0,1,1,1)
     for(let j=1;j<6;j++)block(white,0,j,1,.4,.6,.1)
     break
    case 'table':block(c,0,2,0,3,.28,2);for(const k of [-1,1])pole(k,.95,2,.24,wood);break
    case 'crystal':shape(new T.OctahedronGeometry(1),c,0,1.9,0,1,2.8,1).material.emissive.set(c).multiplyScalar(.45);break
    case 'orb':stone(c,0,4,0,3,3,3);break
    case 'rock':stone(c,0,.7,0,4,3,3);break
    default:block(c,0,1,0,2,2,2)
   }
  })
 }
 if(garden){
  // Keep the sightline open. Reuse the wind-driven grove for planted locations.
  add(box,night?0x16384a:0x5b9153,0,floor-.25,-12,140,.5,64)
  const lights=new Float32Array(3*n*16)
  for(let i=0;i<lights.length;i+=3){
   lights[i]=Math.sin(i*43)*19
   lights[i+1]=floor+.35+Math.sin(i*31)**2*11
   lights[i+2]=-4-i%17
  }
  const sparks=new T.BufferGeometry()
  sparks.setAttribute('position',new T.BufferAttribute(lights,3))
  scene.add(new T.Points(sparks,new T.PointsMaterial({color:night?0xffed97:0xffffeb,size:.115})))
  if(night){
   const moon=new T.Mesh(new T.SphereGeometry(1.2,40,24),new T.MeshBasicMaterial({color:0xfff4d5,fog:false}))
   moon.position.set(-3.2,5.75,-12);scene.add(moon)
  }
  const flowers=new T.InstancedMesh(new T.SphereGeometry(.5,10,8),new T.MeshStandardMaterial({roughness:.65}),n*12*6)
  const petal=new T.Object3D()
  for(let i=0;i<n*12;i++){
   const x=(i%2?1:-1)*(3.8+Math.sin(i*13)**2*10),z=1-i%17
   for(let j=0;j<6;j++){
    const theta=j*Math.PI*.4,r=j===5?0:.105
    petal.position.set(x+r*Math.cos(theta),floor+.16+.08*Math.sin(i*31)+r*Math.sin(theta),z+(j===5?.04:0))
    petal.rotation.z=theta;petal.scale.set(j===5?.1:.18,.1,.1);petal.updateMatrix()
    flowers.setMatrixAt(i*6+j,petal.matrix)
    flowers.setColorAt(i*6+j,new T.Color(j===5?0xffc335:i%3?0xba9aff:0xffd9eb))
   }
  }
  scene.add(flowers)
 }else if(custom)compose()
 else if(place!=='space'){
  add(box,sea?0x559ca9:place==='desert'?0xeeb573:0x79aa74,0,floor-.25,-12,140,.5,64)
  if(!sea)add(box,place==='desert'?0xf2c490:0xd4c2a7,0,floor-.09,0,100,.2,9).userData.finishKind=place==='desert'?'terrain':'paving'
 }
 if(place==='campus'){
  add(box,0xd4c2a7,0,floor-.095,-10,4,.2,13)
  try{
   const {GLTFLoader}=await import('/warehouse/gltf.js')
   const {scene:hall}=await new GLTFLoader().loadAsync('/studio/meridian.glb')
   const bounds=new T.Box3().setFromObject(hall),center=bounds.getCenter(new T.Vector3())
   const scale=14/(bounds.max.y-bounds.min.y)
   hall.scale.setScalar(scale)
   hall.position.set(-center.x*scale,floor-bounds.min.y*scale,-13-bounds.max.z*scale)
   scene.add(hall);source='Meridian Hall'
  }catch{
   source='campus fallback'
   add(box,0xad6957,0,floor+5,-18,29,10,6)
   for(let i=-6;i<=6;i++)for(let j=0;j<2;j++)add(box,0x36536c,i*2,floor+2.6+4*j,-14.95,1.1,2.8,.2)
   add(box,0x3e5369,0,floor+10,-18,30,.6,7)
  }
 }
 if(garden||place==='forest'||place==='campus'){
  const trees=new T.Group()
  for(let i=0;i<n*2;i++){
   const marker=new T.Group();marker.name='Linden'+i
   marker.position.set((i%2?1:-1)*(5.5+4*Math.sin(i*17)**2+i*.47),0,-5-i%5*2)
   barriers.push({x:marker.position.x,z:marker.position.z,radius:1.05,h:9})
   trees.add(marker)
  }
  try{
   const {grove,wind}=await import('/studio/milo-grove.js')
   grove(trees);breeze=wind
  }catch{
   for(const {position:p} of trees.children){
    add(box,0x76482e,p.x,floor+3,p.z,.6,6,.6)
    add(rock,0x467946,p.x,floor+7,p.z,6,7,5)
   }
  }
  trees.position.y=floor;scene.add(trees)
 }else if(!custom){
  for(let i=0;i<n*3;i++){
   const x=Math.sin(i*57)*26,z=-8-i%8*3,h=3+6*Math.sin(i*13)**2
   if(place==='desert'){
    add(rock,i%2?0xae5a41:0xd48457,x,floor,-12+z,9,h*2,11)
    if(i%4===0)add(new T.CylinderGeometry(.27,.4,1),0x51885e,x,floor+1.8,z,1,3.6,1)
   }else if(sea){
    barriers.push({x,z,radius:2.35,h:h*.59-2})
    add(rock,0x235b71,x,floor,z,5,h*.59,4)
    for(let j=-1;j<=1;j++)add(rock,i%2?0xec9382:0x68cda8,x+j*.42,floor+1,z+2,.45,h*.4,.6).rotation.z=-j*.32
   }else if(i<4)add(rock,0x866fc2,x,Math.sin(i*42)*8,z,h,h,h)
  }
  if(sea||place==='space')for(let i=0;i<n*14;i++){
   const r=.04+.12*(i%7)/7
   const dot=add(rock,0xcaffff,Math.sin(i*29)*26,i%29-12,-6-i%22,r,r,r)
   if(sea)drift.push(dot)
  }
 }
 // A spline standing in for an entire water surface reads as a pole.
 const details=sea&&design?.nodes?{...design,nodes:design.nodes.filter(n=>{
  if(n.target!=='scenery')return true
  if(/(ocean|water|sea)[ _-]*(surface|plane|background|floor|bed|water)$/i.test(n.name))return false
  if(n.parent!=='root'||design.nodes.some(child=>child.parent===n.name))return true
  const span=i=>Math.max(...n.path.map(v=>v[i]))-Math.min(...n.path.map(v=>v[i]))
  const width=Math.max(span(0),span(2))+2*Math.max(...n.path.map(v=>v[3]))
  return width>=.15*span(1)
 })}:design
 const detail=sculpt(details,['scenery'])
 const landmark=detail.byTarget.get('scenery')
 if(landmark){
  scenery(landmark,floor,-6.1,-5,6.5)
  scene.add(landmark)
 }
 let groundCrowd=false,hero=null
 function attach(model){
  hero=model
  groundCrowd=!!model.userData.groundCrowd
  // A count edit swaps the rig while the same environment keeps animating.
  for(const {shadow} of shadows.splice(0)){
   scene.remove(shadow)
   shadow.geometry.dispose()
   shadow.material.dispose()
  }
  scene.add(model)
  if(sea||place==='space')return
  for(const actor of model.children){
   if(actor.userData.crowd)continue
   const shadow=new T.Mesh(new T.CircleGeometry(1,36),new T.MeshBasicMaterial({color:0x302335,transparent:true,opacity:.23,depthWrite:false}))
   shadow.rotation.x=-Math.PI/2
   shadow.scale.set(1.05*actor.scale.x,.73*actor.scale.x,1)
   scene.add(shadow)
   shadows.push({actor,shadow})
  }
 }
 // Multi-field groups share a simulation clock. A single school still spans the ocean.
 const shared=ensemble?.filter(entry=>entry.motion).length>1
 const fields=[]
 if(shared)ensemble.forEach((entry,i)=>{
  if(!entry.motion)return
  const group=new T.Group()
  group.position.set(...ensembleHomes[i],-.55)
  group.scale.setScalar(i===0?.45:.34)
  scene.add(group)
  const step=motionField(group,entry.motion)
  fields.push(t=>{group.visible=!!entry.look;if(group.visible)step?.(t)})
 })

 // Universal Celeste-derived World Systems: platform step-up, 3 interactive goals,
 // 3D weather particles, time-of-day lighting, isometric camera, sprint, and fast travel.
 const TIME_MODES=[
  {id:'default',label:night?'🌙 Night':gold?'🌇 Golden':'☀ Day',bg:sky,fog:sky,sunCol:gold?0xffcb91:0xfff6e7,sunInt:2.0,hemiSky:night?0xb1ccff:0xfffafa,hemiGnd:0xa1bade,hemiInt:1.55},
  {id:'morning',label:'☀ Morning',bg:0xbfe2f6,fog:0xdcebf2,sunCol:0xffedd1,sunInt:2.15,hemiSky:0xfff9ee,hemiGnd:0xc8adb2,hemiInt:1.85},
  {id:'golden',label:'🌇 Golden',bg:0xf2b588,fog:0xf0c7a5,sunCol:0xffb067,sunInt:2.0,hemiSky:0xffd8b3,hemiGnd:0x8a6573,hemiInt:1.45},
  {id:'night',label:'🌙 Night',bg:0x101d35,fog:0x162642,sunCol:0x9cbcff,sunInt:1.1,hemiSky:0x5f7eb8,hemiGnd:0x1d2538,hemiInt:.9}
 ]
 const WEATHER_MODES=[{id:'clear',label:'☁ Clear'},{id:'rain',label:'🌧 Rain'},{id:'snow',label:'❄ Snow'}]
 const CAMERA_MODES=[{id:'follow',label:'🎥 Follow'},{id:'isometric',label:'📐 Isometric'},{id:'close',label:'🎬 Close'}]
 const worldKey='medallion_milo_world_'+String(source||place).toLowerCase().replace(/[^a-z0-9]+/g,'_')
 let worldState={found:[],timeIdx:0,weatherIdx:0,cameraIdx:0}
 try{
  const saved=JSON.parse(localStorage.getItem(worldKey)||'null')
  if(saved&&typeof saved==='object')worldState={...worldState,...saved,found:Array.isArray(saved.found)?saved.found:[]}
 }catch{}
 const saveWorld=()=>{try{localStorage.setItem(worldKey,JSON.stringify(worldState))}catch{}}

 // 3 grounded 3D objective crystals placed in clear walkable spots around the set.
 const goalSpots=[[-5.5,-3.5,'North Landmark'],[5.5,-2.5,'East Vista'],[0,4.5,'South Overlook']]
 const goals=goalSpots.map(([gx,gz,label],idx)=>{
  const grp=new T.Group()
  const crystal=new T.Mesh(new T.OctahedronGeometry(.42),new T.MeshStandardMaterial({color:0xffcf57,emissive:0x553b00,roughness:.3}))
  crystal.position.y=1.15
  const ring=new T.Mesh(new T.RingGeometry(.56,.66,32),new T.MeshBasicMaterial({color:0x87ffe2,side:T.DoubleSide,transparent:true,opacity:.85}))
  ring.rotation.x=-Math.PI/2;ring.position.y=.08
  grp.add(crystal,ring)
  grp.position.set(gx,floor,gz)
  grp.visible=false
  scene.add(grp)
  return {idx,x:gx,z:gz,label,grp,crystal,ring}
 })

 // 3D Weather particles
 const wCount=300,wPos=new Float32Array(wCount*3),wVel=new Float32Array(wCount)
 for(let i=0;i<wCount;i++){
  wPos[i*3]=(Math.random()-.5)*32;wPos[i*3+1]=floor+Math.random()*16;wPos[i*3+2]=(Math.random()-.5)*32
  wVel[i]=.75+Math.random()*.55
 }
 const wGeo=new T.BufferGeometry()
 wGeo.setAttribute('position',new T.BufferAttribute(wPos,3))
 const wMat=new T.PointsMaterial({color:0xd8f0ff,size:.16,transparent:true,opacity:.78,depthWrite:false})
 const wPoints=new T.Points(wGeo,wMat)
 wPoints.visible=false;wPoints.frustumCulled=false
 scene.add(wPoints)

 // Compact Play-Mode HUD (hidden during preview/chat, active during Play mode).
 const hud=document.createElement('div'),dialog=document.createElement('dialog'),toast=document.createElement('div')
 hud.className='campusGuide';dialog.className='campusMeeting';toast.className='campusToast'
 hud.hidden=true;toast.hidden=true
 hud.innerHTML=`
  <button type="button" class="campusSemester" aria-label="Open World Goals">🎯 0/3 Goals · ${String(source||place)}</button>
  <button type="button" class="campusTalk" hidden>✨ Inspect · E</button>
  <div class="campusBar">
   <button type="button" class="campusChip" data-act="sprint" aria-pressed="false">🏃 Sprint</button>
   <button type="button" class="campusChip" data-act="time">${TIME_MODES[0].label}</button>
   <button type="button" class="campusChip" data-act="weather">☁ Clear</button>
   <button type="button" class="campusChip" data-act="camera">🎥 Follow</button>
   <button type="button" class="campusChip" data-act="travel">⚡ Fast Travel</button>
   <button type="button" class="campusChip" data-act="edit" aria-pressed="false">🛠 Edit</button>
  </div>`
 const goalBtn=hud.querySelector('.campusSemester')
 const talkBtn=hud.querySelector('.campusTalk')
 const sprintBtn=hud.querySelector('[data-act="sprint"]')
 const timeBtn=hud.querySelector('[data-act="time"]')
 const weatherBtn=hud.querySelector('[data-act="weather"]')
 const cameraBtn=hud.querySelector('[data-act="camera"]')
 const travelBtn=hud.querySelector('[data-act="travel"]')
 const editBtn=hud.querySelector('[data-act="edit"]')
 document.body.append(hud,dialog,toast)

 let canvasEl=null
 const editor=attachWorldEditor({
  scene,getCamera:()=>lens,getCanvas:()=>canvasEl,floor,worldKey:'milo_'+String(source||place),
  onChange:(items,placed)=>{if(placed)showToast(`🛠 Placed ${placed.kind} (${items.length} props)`)}
 })
 editBtn.onclick=()=>{
  const on=editor.toggle()
  editBtn.setAttribute('aria-pressed',String(on))
  showToast(on?'🛠 Edit Mode ON · Click ground to place props':'✓ Edit Mode OFF')
 }

 let sprinting=false,pendingTeleport=null,nearGoal=null,toastTimer=null,poseTimer=null,lastFrameT=0
 function showToast(msg){
  toast.textContent=msg;toast.hidden=false
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>{toast.hidden=true},3000)
 }
 function refreshHud(){
  const nFound=worldState.found.length
  goalBtn.textContent=`🎯 ${nFound}/${goals.length} Goals · ${String(source||place)}`
  goalBtn.dataset.goals=String(nFound)
 }
 function applyTime(){
  const cfg=TIME_MODES[worldState.timeIdx%TIME_MODES.length]
  scene.background.set(cfg.bg)
  if(scene.fog)scene.fog.color.set(cfg.fog)
  sun.color.set(cfg.sunCol);sun.intensity=cfg.sunInt
  hemi.color.set(cfg.hemiSky);hemi.groundColor.set(cfg.hemiGnd);hemi.intensity=cfg.hemiInt
  timeBtn.textContent=cfg.label
 }
 function applyWeather(){
  const cfg=WEATHER_MODES[worldState.weatherIdx%WEATHER_MODES.length]
  weatherBtn.textContent=cfg.label
  wPoints.visible=cfg.id!=='clear'
  wMat.color.setHex(cfg.id==='snow'?0xffffff:0xaedbff)
  wMat.size=cfg.id==='snow'?.23:.15
 }
 function applyCamera(){
  cameraBtn.textContent=CAMERA_MODES[worldState.cameraIdx%CAMERA_MODES.length].label
 }
 applyTime();applyWeather();applyCamera();refreshHud()

 function nextGoal(){return goals.find(g=>!worldState.found.includes(g.idx))||goals[0]}
 function teleportToGoal(g){
  if(!g)return
  pendingTeleport={x:g.x,z:g.z+1.1}
  showToast(`⚡ Fast-traveled to ${g.label}`)
 }
 function meet(){
  if(!nearGoal)return
  if(!worldState.found.includes(nearGoal.idx)){
   worldState.found.push(nearGoal.idx);saveWorld();refreshHud()
   if(hero){
    hero.userData.actionPose='celebrate'
    clearTimeout(poseTimer)
    poseTimer=setTimeout(()=>{if(hero&&hero.userData.actionPose==='celebrate')hero.userData.actionPose=null},2200)
   }
   showToast(worldState.found.length>=goals.length?`🎉 All ${goals.length} ${source||place} goals complete!`:`✅ Discovered ${nearGoal.label} (${worldState.found.length}/${goals.length})`)
  }
 }
 talkBtn.onclick=meet
 sprintBtn.onclick=()=>{sprinting=!sprinting;sprintBtn.setAttribute('aria-pressed',String(sprinting));showToast(sprinting?'🏃 Sprint ON (1.65× speed)':'🚶 Walking pace')}
 timeBtn.onclick=()=>{worldState.timeIdx=(worldState.timeIdx+1)%TIME_MODES.length;applyTime();saveWorld()}
 weatherBtn.onclick=()=>{worldState.weatherIdx=(worldState.weatherIdx+1)%WEATHER_MODES.length;applyWeather();saveWorld()}
 cameraBtn.onclick=()=>{worldState.cameraIdx=(worldState.cameraIdx+1)%CAMERA_MODES.length;applyCamera();saveWorld()}
 travelBtn.onclick=()=>teleportToGoal(nextGoal())
 goalBtn.onclick=()=>{
  dialog.replaceChildren()
  const addEl=(tag,text,fn,cls='')=>{const el=document.createElement(tag);el.textContent=text;if(cls)el.className=cls;if(fn){el.type='button';el.onclick=fn}dialog.append(el);return el}
  addEl('small',`WORLD EXPLORATION · ${String(source||place).toUpperCase()}`)
  addEl('h2',`${worldState.found.length}/${goals.length} Goals Complete`)
  for(const g of goals){
   const done=worldState.found.includes(g.idx)
   const row=document.createElement('div');row.className='campusGoal'+(done?' done':'')
   row.textContent=`${done?'✅':'⬜'} ${g.label}`
   dialog.append(row)
  }
  addEl('button','⚡ Fast-Travel to Next Goal',()=>{teleportToGoal(nextGoal());dialog.close()})
  addEl('button','Reset World Goals',()=>{worldState.found=[];saveWorld();refreshHud();showToast('✨ World goals reset');dialog.close()})
  addEl('button','Back to World',()=>dialog.close())
  dialog.showModal()
 }

 // Platform / low-stair step-up physics for all Transform Milo sets
 function elevation(x,z,curH=0){
  let top=editor.elevationAt(x,z,curH)
  for(const b of barriers){
   if(Math.hypot(x-b.x,z-b.z)<=b.radius&&b.h<=1.35&&curH+.75>=b.h)top=Math.max(top,b.h)
  }
  return top
 }
 function clear(x,z,curH=0){
  if(Math.abs(x)>13.5||z<-11.5||z>9.5)return false
  if(editor.isBlocked(x,z,curH))return false
  return barriers.every(b=>Math.hypot(x-b.x,z-b.z)>b.radius||(b.h<=1.35&&curH+.75>=b.h)||curH>b.h)
 }

 const shadows=[],animate=shared?t=>fields.forEach(step=>step(t)):motion&&motionField(scene,motion)
 return {
  scene,lens,barriers,source,clear,elevation,meet,editor,
  get sprinting(){return sprinting},
  get pendingTeleport(){return pendingTeleport},
  set pendingTeleport(v){pendingTeleport=v},
  hide(){hud.hidden=true;toast.hidden=true;editor.setActive(false);editBtn.setAttribute('aria-pressed','false');if(dialog.open)dialog.close()},
  attach,
  render(renderer,camera,t,follow){
   canvasEl=renderer.domElement
   const dt=lastFrameT?Math.min(.08,Math.max(0,t-lastFrameT)):.016
   lastFrameT=t
   hud.hidden=!follow||dialog.open
   for(const g of goals){
    const done=worldState.found.includes(g.idx)
    g.grp.visible=!!follow&&!done
    if(g.grp.visible){
     g.crystal.rotation.y=t*1.8+g.idx
     g.crystal.position.y=1.15+.14*Math.sin(t*2.8+g.idx)
    }
   }
   const px=hero?.position.x||0,pz=hero?.position.z||0
   if(follow){
    nearGoal=goals.find(g=>!worldState.found.includes(g.idx)&&Math.hypot(g.x-px,g.z-pz)<2.6)||null
    talkBtn.hidden=!nearGoal
    if(nearGoal)talkBtn.textContent=`✨ Inspect ${nearGoal.label} · E`
   }else{nearGoal=null;talkBtn.hidden=true}

   if(wPoints.visible){
    const wMode=WEATHER_MODES[worldState.weatherIdx%WEATHER_MODES.length].id
    const fall=wMode==='snow'?2.2:13.5,pa=wGeo.attributes.position
    for(let i=0;i<wCount;i++){
     let py=pa.getY(i)-fall*wVel[i]*dt
     let wx=pa.getX(i)+(wMode==='snow'?Math.sin(t*1.5+i)*.45*dt:0)
     if(py<floor-.4){py=floor+14+Math.random()*4;wx=px+(Math.random()-.5)*30;pa.setZ(i,pz+(Math.random()-.5)*30)}
     pa.setX(i,wx);pa.setY(i,py)
    }
    pa.needsUpdate=true
   }

   const {left,right,top,bottom,zoom}=camera
   lens.aspect=(right-left)/(top-bottom)
   lens.fov=2*Math.atan((top-bottom)/32)*180/Math.PI
   lens.zoom=zoom;lens.updateProjectionMatrix()
   lens.projectionMatrix.elements[8]=(right+left)/(right-left)*zoom
   lens.projectionMatrix.elements[9]=(top+bottom)/(top-bottom)*zoom
   lens.projectionMatrixInverse.copy(lens.projectionMatrix).invert()
   if(follow){
    const camMode=CAMERA_MODES[worldState.cameraIdx%CAMERA_MODES.length].id
    if(camMode==='isometric'){
     lens.position.set(follow.x+12.5,follow.y+12.5,follow.z+12.5)
     lens.lookAt(follow)
    }else if(camMode==='close'){
     lens.position.copy(camera.position).multiplyScalar(.58).add(follow)
     lens.lookAt(follow)
    }else{
     lens.position.copy(camera.position).add(follow);lens.lookAt(follow)
    }
   }else if(groundCrowd){lens.position.copy(camera.position);lens.position.y=Math.max(10,lens.position.y);lens.lookAt(0,floor+.6,0)}
   else {lens.position.copy(camera.position);lens.position.y=Math.max(2,lens.position.y);lens.lookAt(0,0,0)}
   for(const {actor,shadow} of shadows){
    actor.getWorldPosition(shadow.position)
    const groundOffset=elevation(shadow.position.x,shadow.position.z,Math.max(0,shadow.position.y-floor))
    shadow.position.y=floor+groundOffset+.022
    shadow.scale.set(1.05*actor.scale.x,.73*actor.scale.x,1).multiplyScalar(follow?.39:1)
   }
   clock.value=t
   animate?.(t)
   detail.tick(t)
   if(breeze)breeze.value=t
   drift.forEach((m,i)=>m.position.y=(i*7.71+t*.72)%21-3.6)
   renderer.render(scene,lens)
  },dispose(){
   clearTimeout(toastTimer);clearTimeout(poseTimer)
   editor.dispose()
   hud.remove();dialog.remove();toast.remove()
   wGeo.dispose();wMat.dispose()
   const assets=new Set([box,rock])
   scene.traverse(o=>{
    if(o.isInstancedMesh)o.dispose()
    if(o.geometry)assets.add(o.geometry)
    for(const mat of [].concat(o.material||[])){assets.add(mat);if(mat.map)assets.add(mat.map)}
   })
   assets.forEach(o=>o.dispose())
  }
 }
}

// A motion directive owns its instances. They never become joints in Milo's rig.
export function motionField(scene,text){
 const match=/^([a-z ]+?)\s*[-–—:]\s*(\d+)\s+(.+)/i.exec(text.trim())
 if(!match)return
 const kind=match[1].toLowerCase(),n=T.MathUtils.clamp(+match[2],1,72),description=match[3].toLowerCase()
 const rate=T.MathUtils.clamp(Number(description.match(/field at (\d+)% speed/)?.[1]??100)/100,.25,2)
 const fish=/fish|koi/.test(description),birds=/birds/.test(description),bee=/bees/.test(description)
 const {sin,cos,sqrt,PI}=Math,tau=2*PI
 const color=/koi|amber|brass|bee|ember|dust/.test(description)?0xffad35:
  /violet|amethyst/.test(description)?0xcb92ff:/pink|flower/.test(description)?0xff91bc:
  /fireflies|spell|stars/.test(description)?0xffee72:fish?0x59e7ff:0xc3efff
 function batch(geometry,tint,glow=false){
  const material=glow?new T.MeshBasicMaterial({color:tint}):new T.MeshStandardMaterial({color:tint,roughness:.38,metalness:.22})
  const mesh=new T.InstancedMesh(geometry,material,n)
  mesh.frustumCulled=false
  scene.add(mesh)
  return mesh
 }
 const body=batch(kind==='lattice'?new T.OctahedronGeometry():new T.SphereGeometry(1,12,8),color,/fireflies|sparks|embers|stars/.test(description))
 if(kind==='schooling')body.name='Schooling agents'
 const fin=fish?batch(new T.ConeGeometry(1,2,4).rotateZ(-PI/2),0xff765f):null
 const eye=fish||bee?batch(new T.SphereGeometry(1,8,6),0x061734,true):null
 const wings=birds||bee?[-1,1].map(()=>batch(new T.SphereGeometry(1,8,6),0xfff9df)):null
 const rod=kind==='pendulum'?batch(new T.BoxGeometry(1,1,1),0xe1ac56):null
 const obj=new T.Object3D()
 function place(mesh,i,x,y,z,a,w,h=w,d=h){
  obj.position.set(x,y,z);obj.rotation.z=a;obj.scale.set(w,h,d)
  obj.updateMatrix();mesh.setMatrixAt(i,obj.matrix)
 }
 const agents=Array.from({length:n},(_,i)=>({
  group:i%2?1:-1,
  x:kind==='schooling'?(i%2?4.75:-4.75)+2.1*sqrt((i+1)/n)*cos(i*2.4):3.5*cos(i*2.4)+.65*sin(i*4),
  y:kind==='schooling'?1.75*sqrt((i+1)/n)*sin(i*2.4):2.6*sin(i*2.4),vx:.4*cos(i*5),vy:i%2?1.65:-1.65,
  phase:i*2.4,frequency:3+.22*sin(i*17)
 }))
 let time=0,last,carry=0
 const dt=1/60
 function step(){
  time+=dt
  if(kind==='schooling'){
   // Compute forces from a common snapshot so list order cannot steer the school.
   for(const a of agents){
    let ax=0,ay=0,count=0
    for(const b of agents){
     const dx=b.x-a.x,dy=b.y-a.y,r=dx*dx+dy*dy
     if(a===b||r>3.24)continue
     const pull=.65-1.35*Math.max(0,1-r/.65)/Math.max(.04,r)
     ax+=pull*dx+1.4*(b.vx-a.vx);ay+=pull*dy+1.4*(b.vy-a.vy);count++
    }
    const u=time*.58,side=a.group
    const tx=side*5.25*cos(u)+.65*sin(u*3)+1.25*cos(a.phase)*sin(a.phase*7),ty=side*3.1*sin(u)+.4*sin(u*4)+.9*sin(a.phase)*sin(a.phase*7)
    a.ax=ax/(count||1)+1.4*(tx-a.x)-1.5*a.vx
    a.ay=ay/(count||1)+1.4*(ty-a.y)-1.5*a.vy
   }
   for(const a of agents){
    a.vx+=dt*a.ax;a.vy+=dt*a.ay;a.x+=dt*a.vx;a.y+=dt*a.vy
   }
  }else if(kind==='synchrony'){
   for(const a of agents){
    let sum=0,count=0
    for(const b of agents)if((a.x-b.x)**2+(a.y-b.y)**2<6){sum+=sin(b.phase-a.phase);count++}
    a.next=a.phase+dt*(a.frequency+3*sum/count)
   }
   for(const a of agents)a.phase=a.next
  }
 }
 return t=>{
  carry+=rate*Math.min(.15,Math.max(0,t-(last??t)));last=t
  while(carry>=dt){step();carry-=dt}
  for(let i=0;i<n;i++){
   const p=agents[i],f=i/n,u=tau*f,r=(i*.618034)%1,s=i%2?1:-1
   let x=p.x,y=p.y,z=-.9+.6*sin(i*7),angle=0,size=.105,w=1,h=1
   const v=(time*.32+r)%1
   switch(kind){
    case 'schooling':angle=Math.atan2(p.vy,p.vx);break
    case 'vortex':angle=u+time*4/(1+r*3);x=(2.5+2*r)*cos(angle);y=4-7*v;w=1.6;h=.6;break
    case 'ballistics':x=fish?10*v-5:s*(.7+4*v);y=(fish?-2:-3.35)+(fish?19:9)*v*(1-v)*(.55+.45*sin(i)**2);angle=Math.atan2(16*(1-2*v),10);break
    case 'bounce':{
     const g=/low gravity/.test(description)?1.62:9.81
     let speed=sqrt(2*g*(2+r*4)),a=(time+u)%(5*speed/g)
     while(a>2*speed/g){a-=2*speed/g;speed*=.65}
     x=9*f-4.5;y=-3.35+speed*a-g*a*a/2;angle=a*3;w=1.5;break
    }
    case 'synchrony':x+=.45*sin(time+i);y+=.6*cos(time*.7+i);size=.035+.095*(.5+.5*sin(p.phase));break
    case 'current':x=10*((r+time*(.1+.04*sin(i)))%1)-5;y=6*f-3+.6*sin(x+time+f*5);size=.056;break
    case 'figure eight':{
     const a=time*.65+u,b=bee?1:2,c=bee?2:3
     x=4.25*sin(b*a);y=2.75*sin(c*a);angle=Math.atan2(c*cos(c*a),b*cos(b*a));break
    }
    case 'formation':x=s*(.35+4*f)+sin(time);y=3.65-f*2+.4*sin(time*2-f*3);break
    case 'phyllotaxis':angle=i*PI*(3-sqrt(5))+time*.1;x=3+cos(angle)*sqrt(f)*(1.1+.35*sin(time));y=sin(angle)*sqrt(f)*1.5;w=1.7;h=.65;break
    case 'spring':x=9*f-4;y=2.45+.72*sin(4*time-2*u);break
    case 'diffusion':{
     const steps=Math.floor(v*110)
     x=-3;y=-1
     for(let k=1;k<=steps;k++){const a=43758*sin(i*79+k*13);x+=.17*cos(a);y+=.17*sin(a)}
     size=.08*(1-v)+.02;break
    }
    case 'orbit':{
     const radius=3+(i%3)*.82,a=u+time*6/radius**1.5
     x=radius*cos(a);y=.46*radius*sin(a)+.32*x;z=radius*sin(a);break
    }
    case 'jet':x=(r-.5)*v*3;y=-1-4*v;if(/sideways/.test(description)){x=-1-5*v;y=(r-.5)*v*3}size=.15*(1-v);break
    case 'pendulum':{
     const length=1+2*f,a=.5*sin(time*sqrt(9.81/length)),dx=length*sin(a),dy=-length*cos(a)
     x=8*f-4+dx;y=4+dy;place(rod,i,x-dx/2,y-dy/2,z,a,.025,length,.025);size=.15;break
    }
    case 'convection':x=s*(2.25+r)+.6*sin(6*v+time+i);y=7*v-3;size=.04+.14*v;break
    case 'lattice':x=(i%6-2.5)*1.55;y=(Math.floor(i/6)-2.5)*1.15;angle=time*3-Math.hypot(x,y);y+=.36*sin(angle);size=.15+.08*cos(angle);h=1.65;break
   }
   if(fish||bee){
    const a=angle+.23*sin(time*10+i)
    if(fin)place(fin,i,x-.26*cos(angle),y-.26*sin(angle),z,a,.115,.16,.04)
    place(eye,i,x+.12*cos(angle),y+.12*sin(angle),z+.098,0,.032)
    w=2.25;h=1.1
   }
   wings?.forEach((mesh,j)=>{
    const a=(j?1:-1)*(.6+.5*sin(time*7-i*.46))
    place(mesh,i,x+(j?1:-1)*.16*cos(a),y+.16*sin(Math.abs(a)),z,a,.2,.05,.07)
   })
   place(body,i,x,y,z,angle,w*size,h*size,size)
  }
  for(const m of [body,fin,eye,rod,...wings||[]])if(m)m.instanceMatrix.needsUpdate=true
 }
}

export {swimmerSpec,canRenderSchool,compileLook} from './look-plan.js'
