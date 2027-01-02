import {subjectModel,placeDetails} from './world-components.js'
import {planting,ripeFruit,platformScene,meadow,featureObject,tickFeature,surroundings} from './world-features.js'
import {artLayer} from './world-art.js'
import {environment,lighting,terrain} from './world-passes.js'
import {sculpt,fitSculpt,scenery} from './sculpt.js'
import {spring} from './physics.js'
import {buildDistrict} from './population-view.js'
import {register} from './refine.js'
import * as T from 'three'

// The renderer consumes state. All game rules and progress live outside WebGL.
export function sceneFor(root,ir,art={},population,outputs,preview=false){
 const layout=preview?null:outputs?.environment??environment(art)
 const lights=preview?lighting({}):outputs?.lighting??lighting(art)
 const renderer=new T.WebGLRenderer({antialias:true})
 renderer.setPixelRatio(Math.min(devicePixelRatio,1.6))
 renderer.shadowMap.enabled=true
 renderer.shadowMap.type=T.PCFSoftShadowMap
 const canvas=renderer.domElement
 canvas.tabIndex=0
 canvas.ariaLabel=ir.title+' · Move with arrows or WASD, drag to turn.'
 root.prepend(canvas)
 const scene=new T.Scene(), camera=new T.PerspectiveCamera(60,1,.06,1200)
 function fit(){
  const {clientWidth:w,clientHeight:h}=root
  if(!w||!h)return
  camera.aspect=w/h
  if(preview)camera.setViewOffset(w,h,0,h*.19,w,h)
  camera.updateProjectionMatrix();renderer.setSize(w,h,false)
 }
 const resize=new ResizeObserver(fit)
 resize.observe(root)
 if(preview)fit()
 const player=ir.entities.find(e=>e.role==='player')
 const shoulder=player&&art.shoulder
 if(shoulder)canvas.ariaLabel=ir.title+' · Left and right turn, up and down fly forward and reverse.'
 const bound=Math.max(10,...(art.config?.graph?.nodes||[]).flat().map(Math.abs),...ir.entities.map(e=>Math.max(Math.abs(e.position[0])+e.size[0]/2,Math.abs(e.position[2])+e.size[2]/2)))
 const floor=ir.state?.groundY??Math.min(...ir.entities.map(e=>e.position[1]-e.size[1]/2))
 const hemi=new T.HemisphereLight(lights.sky,0x8878a5,1.8)
 const sun=new T.DirectionalLight(lights.key,2.2)
 sun.position.set(14,lights.height,-13);sun.castShadow=true
 sun.shadow.mapSize.set(1024,1024)
 Object.assign(sun.shadow.camera,{left:-24,right:24,bottom:-24,top:24,far:90})
 sun.shadow.normalBias=.045
 scene.add(hemi,sun)
 function mesh(geometry,color,unlit=false){
  const obj=new T.Mesh(geometry,unlit?new T.MeshBasicMaterial({color}):new T.MeshStandardMaterial({color,roughness:.78,flatShading:true}))
  obj.castShadow=obj.receiveShadow=!unlit
  scene.add(obj);return obj
 }
 const ground=mesh(new T.PlaneGeometry(bound*5,bound*5),lights.ground)
 ground.userData.terrain=true
 ground.material.roughness=lights.roughness
 ground.rotation.x=-Math.PI/2;ground.position.y=floor-.02;ground.castShadow=false
 // Size the architectural shell from the playable footprint. Instancing
 // keeps repeated supports and surface details to one draw per material.
 const structure=ir.state?.composition
 if(structure?.enclosure){
  const {enclosure,pathway,accent,layout}=structure
  const depth=bound+10,width=layout==='trail'?Math.max(6,...ir.entities.map(e=>Math.abs(e.position[0])+2)):bound+4
  const batches=new Map()
  function beam(color,x,y,z,w,h,d,angle=0,glow=false){
   const key=color+':'+glow
   if(!batches.has(key))batches.set(key,{color,glow,rows:[]})
   const matrix=new T.Matrix4().makeRotationZ(angle)
   matrix.scale(new T.Vector3(w,h,d)).setPosition(x,y+floor,z)
   batches.get(key).rows.push(matrix)
  }
  if(enclosure!=='open'){
   const arch=enclosure==='vault'
   for(const side of [-1,1]){
    beam('#445064',side*width,arch?1.5:4,0,.24,arch?3:8,depth*2)
    for(let z=-depth;z<depth;z+=5){
     beam('#253750',side*(width-.19),3,z,.38,6,.45)
     beam(accent,side*(width-.46),3,z,.22,.35,1.8,0,true)
    }
   }
   if(enclosure==='hall')beam('#364353',0,8,0,width*2,.25,depth*2)
   if(arch)for(let i=0;i<24;i++){
    const a=(i+.5)*Math.PI/24,x=Math.cos(a),y=Math.sin(a)
    beam('#344355',width*x,3+width*y,0,.23,width*.134,depth*2,a)
    for(let z=-depth;z<depth;z+=5)beam('#657486',(width-.18)*x,3+(width-.18)*y,z,.28,width*.134,.38,a)
   }
  }
  if(pathway!=='none'&&layout==='trail'){
   const rails=pathway==='rails',road=pathway==='road'
   for(let z=-depth;z<depth;z+=1){
    beam(rails?'#594536':pathway==='boards'?'#966b49':'#56606c',0,.006,z,rails?3.5:6,.05,rails?.32:.975)
    if(road&&Math.floor(z)%3===0)beam('#ffdc78',0,.04,z,.1,.02,1.5)
   }
   if(rails)for(const side of [-1,1])beam('#afbdd0',side*1.12,.08,0,.14,.12,depth*2)
  }
  for(const {color,glow,rows} of batches.values()){
   const material=glow?new T.MeshBasicMaterial({color}):new T.MeshStandardMaterial({color,roughness:.45})
   const group=new T.InstancedMesh(new T.BoxGeometry(),material,rows.length)
   rows.forEach((m,i)=>group.setMatrixAt(i,m))
   group.receiveShadow=true
   scene.add(group)
  }
 }
 let water
 if(art.shallows||art.navigation){
  const surface=new T.PlaneGeometry(bound*5,bound*5,112,112)
  water=mesh(surface,art.navigation?0x22556a:0x0aacab)
  water.rotation.x=-Math.PI/2
  water.material.transparent=true;water.material.opacity=.58
  water.material.roughness=.19;water.material.depthWrite=false
  water.castShadow=false
  for(let i=0;!art.navigation&&i<78;i++){
   const a=i*2.4,r=bound*(.87+.19*Math.sin(i*7))
   const rock=mesh(new T.DodecahedronGeometry(1,1),[0x36505c,0x567787,0x496072][i%3])
   rock.position.set(r*Math.cos(a),-.26,r*Math.sin(a))
   rock.scale.set(1.15+.44*Math.cos(i),.85+.33*Math.cos(i*5),1.22)
   rock.rotation.y=a
  }
 }
 function tunnel({start,half,span=1}){
  const length=2*start+20
  const bar=(x,y,z,w,h,d,color,glow=false)=>{
   const part=mesh(new T.BoxGeometry(w*span,h,d),color)
   part.position.set(x*span,y,z)
   if(glow){part.material.emissive.set(color);part.material.emissiveIntensity=1.3}
  }
  for(const side of [-1,1]){
   for(const offset of [-.68,.68])bar(side*half+offset,.13,0,.11,.15,length,0xb7cfde)
   bar(side*5.8,3.4,0,.6,7,length,0x233044)
   bar(side*5.46,1,0,.09,.09,length,0xff9f37,true)
   for(let z=-start-6;z<start+9;z+=6){
    bar(side*5.32,3.4,z,.36,7,.52,0x49576b)
    bar(side*5.08,3.8,z,.14,.24,2.4,0xffbd65,true)
   }
  }
  bar(0,7,0,12,.32,length,0x141e32)
  for(let z=-start-6;z<start+9;z+=6){
   bar(0,6.6,z,11,.56,.52,0x3b4657)
   bar(0,6.24,z,2,.11,.46,0x98ecff,true)
  }
  for(let z=-start-6;z<start+8;z+=1.3)bar(0,.025,z,6.3,.1,.36,0x39495c)
  bar(0,4.7,-start,9,.25,.4,0x4effc7,true)
 }
 const sky=new T.Mesh(new T.SphereGeometry(850,40,24),new T.ShaderMaterial({
  side:T.BackSide,depthWrite:false,uniforms:{tint:{value:new T.Color(0xffffff)},hasImage:{value:false},panorama:{value:null},sunset:{value:art.sunset?1:0},night:{value:0}},
  vertexShader:'varying vec3 dir;void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:`varying vec3 dir;uniform float night,sunset;uniform vec3 tint;uniform bool hasImage;uniform sampler2D panorama;
  void main(){
   vec3 d=normalize(dir);
   float h=smoothstep(-.04,.55,d.y);
   vec3 day=mix(vec3(1.,.65,.43),vec3(.075,.32,.63),h);
   day=mix(day,mix(vec3(1.,.28,.09),vec3(.19,.08,.33),h),sunset);
   vec3 dusk=mix(vec3(.16,.18,.39),vec3(.003,.008,.04),h);
   float r=distance(d,normalize(vec3(.32,.28,-1.)));
   vec3 glow=mix(vec3(1.,.62,.25),vec3(.43,.68,1.),night);
   gl_FragColor=vec4(mix(day,dusk,night)+glow*(1.4*(1.-smoothstep(.068,.071,r))+.45*exp(-7.*r)),1.);
   gl_FragColor.rgb*=tint;
   if(hasImage){
    float u=atan(d.x,-d.z)/6.283185+.5;
    // The top strip supplies atmosphere. Keep foreground subjects out of the sky.
    vec3 zenith=texture2D(panorama,vec2(u,.984),4.).rgb;
    vec3 haze=texture2D(panorama,vec2(u,.93),5.).rgb;
    gl_FragColor.rgb=mix(gl_FragColor.rgb,mix(haze,zenith,h)*(1.-night*.65),1.-sunset*.72);
   }
   #include <colorspace_fragment>
  }`
 }))
 scene.add(sky)
 // Share one procedural window atlas across the skyline.
 let windows
 const blocks=[]
 function applyLights(lights){
  hemi.color.set(lights.sky)
  sun.color.set(lights.key)
  sun.position.y=lights.height
  ground.material.color.set(lights.ground)
  ground.material.roughness=lights.roughness
  if(art.backdrop==='city'){
   const atlas=document.createElement('canvas')
   atlas.width=128;atlas.height=256
   const ctx=atlas.getContext('2d')
   ctx.fillStyle='#000';ctx.fillRect(0,0,128,256)
   for(const [x,y,color] of lights.windows){
    ctx.fillStyle=color
    ctx.fillRect(x,y,9,7)
   }
   windows=new T.CanvasTexture(atlas);windows.colorSpace=T.SRGBColorSpace
  }
  for(const block of blocks)illuminate(block)
 }
 function illuminate(group){
  if(!windows)return
  group.material.emissiveMap=windows
  group.material.emissive.set(0xffffff)
  group.material.emissiveIntensity=.54
  group.material.needsUpdate=true
 }
 if(!preview)applyLights(lights)
 // Batch the distant landscape into three draw calls.
 function scatter(count,color,segments,place){
  const geometry=art.backdrop==='city'?new T.BoxGeometry(1,1,1):
   art.orbital||art.backdrop==='rock'?new T.IcosahedronGeometry(.65,1):new T.ConeGeometry(1,1,segments)
  const group=new T.InstancedMesh(geometry,new T.MeshStandardMaterial({color,flatShading:true}),count)
  group.userData.finishKind=art.backdrop==='city'?'masonry':art.backdrop==='rock'||art.orbital?'terrain':'foliage'
  blocks.push(group);illuminate(group)
  const o=new T.Object3D()
  for(let i=0;i<count;i++){
   place(o,i);o.updateMatrix();group.setMatrixAt(i,o.matrix)
  }
  scene.add(group)
 }
 const polar=(o,a,r,h,w,y=0)=>{
  o.position.set(Math.sin(a)*r,floor+y+h/2,Math.cos(a)*r);o.scale.set(w,h,w);o.rotation.y=a
 }
 function* layoutChunks(layout){
  particles.setAttribute('position',new T.BufferAttribute(layout.particles,3))
  if(art.orbital){
   snow.scale.setScalar(3)
   snow.material.size=.22
  }
  yield
  for(const {placements,color,segments} of layout.layers){
   scatter(placements.length,color,segments,(o,i)=>{
    const [angle,radius,h,w,y]=placements[i]
    polar(o,angle,bound+radius,h,w,y)
   })
   yield
  }
 }
 const geometries={
  box:()=>new T.BoxGeometry(),plane:()=>new T.BoxGeometry(1,.03,1),
  cylinder:()=>new T.CylinderGeometry(.5,.5,1,24),cone:()=>new T.ConeGeometry(.5,1,16),
  torus:()=>new T.TorusGeometry(.43,.07,12,44),sphere:()=>new T.SphereGeometry(.5,24,16)
 }
 function shapeGeometry(shape){
  const data=outputs?.geometry?.[shape]
  if(!data)return geometries[shape]()
  const g=new T.BufferGeometry()
  g.setIndex(new T.BufferAttribute(data.index,1))
  for(const attr of ['position','normal','uv'])g.setAttribute(attr,new T.BufferAttribute(data[attr],attr==='uv'?2:3))
  return g
 }
 // Use the same mesh buffers for the establishing view and the playable world.
 function applyMeshes(){
  if(!population){
   ground.geometry.dispose()
   ground.geometry=outputs?.geometry?.terrain?shapeGeometry('terrain'):terrain(T,art)
   ground.scale.setScalar(bound*5)
  }
  if(art.track?.rails)tunnel(art.track)
  else if(!structure&&/\b(maintenance|rail) cart\b/i.test(player?.label||'')){
   // A free-steering cart needs a wider tunnel than the two-lane track.
   tunnel({start:bound+4,half:.8,span:(bound+6)/5})
  }else if(preview&&art.tunnel)tunnel({start:14,half:2})
  if(art.orbital){
   const planet=mesh(shapeGeometry('sphere'),0x6486cc)
   planet.material.flatShading=false
   planet.scale.setScalar(8)
   planet.position.set(-8,floor+8,-bound-13)
   const ring=mesh(shapeGeometry('torus'),0xffd699)
   ring.scale.set(15,15,2.2)
   ring.position.copy(planet.position)
   ring.rotation.set(1.28,.15,-.25,'ZXY')
   ring.castShadow=planet.castShadow=false
  }
  if(preview&&art.orbital){
   // Survey the central area until spawn coordinates arrive.
   for(const [r,c] of [[3.3,0x76e6ff],[3.04,0x32465b]]){
    const rim=mesh(shapeGeometry('torus'),c,true)
    rim.scale.set(r*2.32,r*2.32,.27)
    rim.rotation.x=Math.PI/2
    rim.position.y=floor+.025
   }
  }
 }
 if(!preview)applyMeshes()
 const course=ir.state?.course
 if(course&&!preview){
  ground.position.y=course.sea?-6-bound*.2:-6
  platformScene(scene,course)
 }
 if(!preview&&ir.state?.harvest)planting(scene,ir.state.harvest,art.seed)
 const field=!preview&&art.roam&&(art.roam.flowers||art.roam.butterflies)?meadow(scene,art):null
 const setting=!preview&&art.features&&Object.values(art.features).some(Boolean)?surroundings(scene,art.features,bound,floor,art.seed):null
 const district=population?buildDistrict(scene,camera,art.config,population):null
 let custom=sculpt(art.sculpt,['scenery',...ir.entities.map(e=>e.id)])
 let landmark=custom.byTarget.get('scenery')
 function addLandmark(){
  if(landmark){
   scenery(landmark,floor,0,-bound-3,Math.min(16,bound*((player||population) ? .85 : .54)))
   scene.add(landmark)
  }
 }
 addLandmark()
 // Keep the rail chassis and lamps when a generated body arrives.
 function railFrame(e,body){
  if(!art.track?.rails||(e!==player&&e.role!=='hazard'))return body
  const group=new T.Group()
  group.scale.fromArray(e.size)
  body.scale.set(.96,.78,.96)
  body.position.y=.09
  group.add(body)
  scene.add(group)
  const trim=(x,y,z,w,h,d,color,lit=false)=>{
   const part=mesh(new T.BoxGeometry(w,h,d),color,lit)
   part.position.set(x,y,z)
   group.add(part)
  }
  trim(0,-.33,0,1,.13,1,0x1a2636)
  trim(0,.47,0,1,.065,1,0x425567)
  trim(0,-.16,.49,.96,.08,.035,0xffb435,true)
  for(const side of [-1,1]){
   trim(side*.39,-.29,.505,.13,.095,.04,0xff3924,true)
   trim(side*.45,.1,.485,.04,.72,.03,0x253648)
   for(const z of [-.32,.32]){
    const wheel=mesh(new T.CylinderGeometry(.14,.14,.12,16),0x152234)
    wheel.rotation.z=Math.PI/2
    wheel.position.set(side*.68/e.size[0],-.37,z)
    wheel.scale.z=e.size[1]/e.size[2]
    group.add(wheel)
   }
  }
  if(e===player)trim(0,.19,.485,.76,.36,.035,0x112936)
  return group
 }
 // Instance stalks, joint bands and foliage around the playable clearing.
 if(art.bamboo){
  const stem=new T.CylinderGeometry(.075,.12,1,8)
  const leaf=new T.OctahedronGeometry(1)
  const o=new T.Object3D()
  function grove(geo,color,count,place){
   const group=new T.InstancedMesh(geo,new T.MeshStandardMaterial({color}),count)
   for(let i=0;i<count;i++){
    place(i);o.updateMatrix();group.setMatrixAt(i,o.matrix)
   }
   scene.add(group)
  }
  function stalk(i){
   const a=i*2.4,r=bound+1+(i*17%61)*.14
   o.position.set(Math.cos(a)*r,0,Math.sin(a)*r)
   o.rotation.set(0,a,0)
  }
  grove(stem,0x44886c,220,i=>{
   stalk(i);const h=6+i%8
   o.position.y=h/2;o.scale.set(1,h,1)
  })
  grove(stem,0x9ebe72,1320,i=>{
   stalk(Math.floor(i/6));o.position.y=i%6+.7;o.scale.set(1.38,.075,1.38)
  })
  grove(leaf,0x438856,1760,i=>{
   stalk(Math.floor(i/8));o.position.y=2+i%8*.69
   o.rotation.z=Math.sin(i)*.95;o.translateX(.55)
   o.scale.set(.88,.11,.16)
  })
 }
 function collectionMesh(e,color){
  const group=new T.Group()
  scene.add(group)
  function piece(geo,c,x,y,z,lit=false){
   const m=mesh(geo,c,lit)
   group.add(m);m.position.set(x,y,z)
   return m
  }
  const stone=0x657584
  const block=(w,h,d,x,y,z,c=stone)=>piece(new T.BoxGeometry(w,h,d),c,x,y,z)
  if(e.role==='player'&&/\bturtle\b/i.test(e.label)){
   const oval=(c,x,y,z,w,h,d)=>{
    const part=piece(new T.SphereGeometry(1,24,16),c,x,y,z)
    part.material.flatShading=false
    part.scale.set(w,h,d)
    return part
   }
   oval(0xffda8b,0,-.085,0,.45,.17,.56)
   oval(0x166457,0,.025,0,.46,.24,.57)
   for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++){
    const plate=piece(new T.CylinderGeometry(.155,.164,.045,6),j===0?0x9bb954:0x63a054,j*.25,.258-.043*(j*j+k*k),k*.268)
    plate.rotation.z=-j*.32;plate.rotation.x=k*.27
   }
   oval(0x75c882,0,.035,-.61,.235,.21,.25)
   const flippers=[]
   for(const side of [-1,1]){
    oval(0x082234,.15*side,.116,-.77,.064,.073,.067)
    oval(0xffffff,.155*side,.148,-.824,.022,.02,.02)
    oval(0x56a674,side*.29,-.065,.47,.118,.064,.21).rotation.y=.4*side
    const fin=oval(0x66c38b,side*.51,-.03,-.14,.365,.067,.125)
    flippers.push(fin)
   }
   group.userData.flippers=flippers
  }else if(e.role==='player'){
   const thorax=piece(new T.SphereGeometry(.3,20,14),0x103043,0,.04,-.12)
   thorax.scale.set(1,1,1.25)
   const abdomen=piece(new T.SphereGeometry(.23,20,14),0xffe676,0,-.04,.26,true)
   abdomen.add(new T.PointLight(0xffdf65,1.8,2.5))
   const wings=[]
   for(const side of [-1,1]){
    const wing=piece(new T.SphereGeometry(1,18,10),0xb9fff0,.36*side,.18,0,true)
    wing.scale.set(.37,.035,.17)
    wing.material.transparent=true
    wing.material.opacity=.77
    wing.rotation.z=side*.45
    wings.push(wing)
    const antenna=piece(new T.CylinderGeometry(.012,.02,.34),0x122536,.16*side,.32,-.23)
    antenna.rotation.z=-side*.48
    piece(new T.SphereGeometry(.048,8,8),0xffe676,side*.24,.47,-.23,true)
   }
   group.userData.wings=wings
  }else if(e.id===ir.state.collection.destination){
   const pool=piece(new T.CylinderGeometry(1,1,.09,48),0x064b72,0,.055,0)
   pool.scale.set(1.5,1,1)
   const ring=piece(new T.TorusGeometry(1,.046,8,64),0x71fff1,0,.121,0,true)
   ring.rotation.x=-Math.PI/2;ring.scale.x=1.5
   // A draft can be replaced by a composition while this mesh still draws.
   // Keep its unlock threshold with the mesh that requested it.
   group.userData.channelGoal=ir.state.collection.spots.length
   group.userData.channel=ring
  }else if(e.role==='landmark'){
   const gate=/gate|arch|door/i.test(e.label)
   if(gate){
    for(const side of [-1,1]){
     block(.56,3.6,.68,side*1.63,-.2,0)
     block(.94,.48,.94,side*1.63,-1.76,0)
     block(.85,.3,.89,side*1.63,1.2,0)
    }
    block(4.4,.42,1,0,1.58,0)
    block(4.8,.16,1.14,0,1.88,0)
   }else block(1.2,4,1.2,0,0,0)
   const halo=piece(new T.TorusGeometry(1,.08,8,48),0xffdf77,0,0,.68,true)
   const glow=new T.PointLight(0xffce63,18,8)
   glow.position.set(0,0,1);halo.add(glow);halo.visible=false
   group.userData.beacon=halo
  }else if(e.role==='hazard'){
   const base=piece(new T.CylinderGeometry(.78,.87,.15,12),0x491635,0,-.34,0)
   base.material.emissive.setHex(0x521024)
   for(let j=0;j<10;j++){
    const a=j*2.4,r=.21+j*.055
    const spike=piece(new T.ConeGeometry(.16,.7+.34*Math.sin(j),5),art.thorns?0x32142c:color,r*Math.cos(a),0,r*Math.sin(a))
    spike.rotation.z=Math.cos(a)*.55
    spike.material.emissive.setHex(0x480f22)
    piece(new T.SphereGeometry(.046,6,4),0xff5875,spike.position.x,.39,spike.position.z,true)
   }
  }else if(/starfish|sea stars?/i.test(e.label)){
   const outline=new T.Shape()
   for(let i=0;i<10;i++){
    const angle=i*Math.PI/5+Math.PI/2,r=i%2?.24:.62
    outline[i?'lineTo':'moveTo'](r*Math.cos(angle),r*Math.sin(angle))
   }
   outline.closePath()
   const star=piece(new T.ExtrudeGeometry(outline,{depth:.09,bevelSize:.055,bevelThickness:.06,bevelSegments:4}),0xff692c,0,0,0)
   star.rotation.x=-.4
   for(let i=0;i<5;i++)for(const r of [.12,.24,.36]){
    const a=i*2*Math.PI/5
    const dot=piece(new T.SphereGeometry(.037,8,6),0xffde81,0,0,0,true)
    star.add(dot);dot.position.set(-r*Math.sin(a),r*Math.cos(a),.16)
   }
   star.material.emissive.setHex(0x702000)
   group.userData.star=star
  }else{
   if(art.shrines){
    block(1.35,.24,1.35,0,-.63,0)
    block(1,.24,1,0,-.4,0)
    for(const x of [-.46,.46])block(.11,1.25,.12,x,.34,0,0x8b4527)
    piece(new T.ConeGeometry(1,.52,4),0x214244,0,1.2,0).rotation.y=Math.PI/4
    block(1.54,.12,1.54,0,.95,0,0xc67935)
   }
   const spark=piece(shapeGeometry(e.shape),art.fireflies?0xffec79:color,0,.35,0,true)
   spark.scale.setScalar(.48)
   const ring=piece(new T.TorusGeometry(.36,.016,6,32),0xffe788,0,.35,0,true)
   const glow=new T.PointLight(0xffc147,4,3.8)
   spark.add(glow)
   group.userData.spark={spark,ring}
  }
  return [e,group]
 }
 function harborMesh(e){
  const g=new T.Group()
  scene.add(g)
  function part(geo,color,x,y,z,lit=false){
   const o=mesh(geo,color,lit)
   o.position.set(x,y,z);g.add(o)
   return o
  }
  const box=(w,h,d,...args)=>part(new T.BoxGeometry(w,h,d),...args)
  const cylinder=(a,b,h,...args)=>part(new T.CylinderGeometry(a,b,h,18),...args)
  if(e.role==='player'){
   const hull=cylinder(.83,.52,.55,0x763719,0,0,0)
   hull.scale.z=1.72
   for(let i=-3;i<=3;i++)box(.185,.06,2.65-.12*i*i,i%2?0xba713e:0xe09452,i*.19,.28,0)
   for(const side of [-1,1]){
    box(.1,.19,2,0x67341e,side*.66,.39,0)
    box(.11,.045,2,0xffce85,side*.66,.51,0)
    cylinder(.055,.055,.1,side<0?0xff5533:0x50ffca,side*.66,.58,-.74,true)
   }
   box(1.23,.14,.29,0x844423,0,.48,.5)
   box(.9,.67,.8,0xe6cc99,0,.64,-.42)
   box(.79,.33,.83,0x203b48,0,.76,-.42)
   box(.05,.36,.84,0xfbe4bc,0,.76,-.42)
   box(1.02,.095,.96,0x9d3218,0,1,-.42)
   cylinder(.045,.06,.67,0x44372e,0,1.34,-.42)
   cylinder(.14,.045,.34,0xdd9a3f,0,1.34,-.55).rotation.x=-Math.PI/2
   part(new T.TorusGeometry(.19,.064,8,24),0xff6524,0,.31,1.38)
  }else if(e.role==='target'){
   for(let i=-5;i<=5;i++)box(.35,.2,2,0x95532d,i*.36,.04,0)
   for(const x of [-1.8,1.8])for(const z of [-.86,.86])cylinder(.13,.15,1.5,0x502d22,x,.12,z)
   for(let j=0;j<5;j++)cylinder(.91-j*.089,1-j*.089,.88,j%2?0xb93929:0xfff1d3,0,.57+j*.88,-.68)
   cylinder(.81,.81,.16,0x233142,0,4.57,-.68)
   cylinder(0,.8,.58,0x833421,0,5.6,-.68)
   const lamp=cylinder(.47,.47,.68,0xffe99e,0,4.98,-.68,true)
   const halo=part(new T.TorusGeometry(.72,.045,8,48),0xffd071,0,4.98,-.68,true)
   lamp.material.fog=halo.material.fog=false
   halo.material.transparent=true
   g.userData.lantern={lamp,halo}
  }else{
   for(let j=-1;j<=1;j++){
    const rock=part(new T.DodecahedronGeometry(.55),j?0x293f4c:0x45535e,.43*j,.08,-.18*j)
    rock.scale.set(.8,j?1:1.9,.92);rock.rotation.z=j*.38
   }
   part(new T.TorusGeometry(.92,.032,6,32),0xffad62,0,-.19,0,true).rotation.x=Math.PI/2
  }
  return [e,g]
 }
 if(structure&&!preview)placeDetails(scene,ir,floor)
 function entityMesh(e){
  if((structure||player&&!course&&!art.activation&&!e.assembly?.length)&&!preview&&!art.navigation&&!shoulder){
   const model=subjectModel(e)
   if(model){
    if(e===player||e.role==='target'){
     if(e===player){const fill=new T.DirectionalLight(0xdbeaff,1.05);fill.position.set(-2,5,6);scene.add(fill)}
     if(e.role==='target')model.traverse(part=>{
      if(part.isInstancedMesh)part.material.emissive.set(0x172035)
     })
    }
    scene.add(model);return [e,model]
   }
  }
  if(art.navigation)return harborMesh(e)
  if(ir.state?.harvest&&e.role==='target')return [e,ripeFruit(scene,e)]
  if(ir.state?.freeRoam&&e.id==='vista'&&!art.roam?.mill)return [e,new T.Group()]
  const feature=featureObject(scene,e)
  if(feature)return [e,feature]
  const color=/^#[a-f0-9]{6}$/i.test(e.color)?e.color:'#64ffde'
  if(art.activation){
   const group=new T.Group()
   scene.add(group)
   function part(geo,c,x,y,z,glow=false){
    const o=mesh(geo,c,glow)
    o.position.set(x,y,z);group.add(o)
    return o
   }
   const disc=(r,h,y,c)=>part(new T.CylinderGeometry(r,r*1.1,h,24),c,0,y,0)
   const rim=(r,y,c)=>{const o=part(new T.TorusGeometry(r,.055,8,40),c,0,y,0,true);o.rotation.x=Math.PI/2;return o}
   if(e.role==='player'){
    part(new T.BoxGeometry(.85,.62,1.16),0x254269,0,0,0)
    part(new T.BoxGeometry(.65,.34,.72),0xffae33,0,.45,0)
    for(const x of [-.46,.46])for(const z of [-.4,.4])
     part(new T.CylinderGeometry(.24,.24,.21,16),0x162534,x,-.29,z).rotation.z=Math.PI/2
    group.userData.gauge=part(new T.BoxGeometry(.62,.14,.06),0x60ffe2,0,.04,.58,true)
   }else if(e.id==='charger'){
    const mirror=disc(1.35,.15,0,0x9ae3ff)
    mirror.material.roughness=.08
    rim(1.32,.09,0x38fff6);rim(.8,.09,0xffffff)
   }else{
    disc(1,.32,-1.82,0x384352);disc(.25,3.6,-.05,0xcb8653)
    disc(.5,.35,1.75,0x253457)
    for(const side of [-1,1]){
     const panel=part(new T.BoxGeometry(1.38,.09,1.7),0x14356f,side,1.45,0)
     panel.rotation.x=.44
     for(let i=-2;i<=2;i++){
      const strip=part(new T.BoxGeometry(.025,.02,1.68),0x99cbef,side+i*.28,1.51,0)
      strip.rotation.x=.44
     }
    }
    group.userData.beam=part(new T.CylinderGeometry(.08,.18,10,12),0x69ffe6,0,7,0,true)
    group.userData.lamp=rim(.87,-1.58,0xffaa24)
   }
   return [e,group]
  }
  if(!course&&ir.state?.collection&&!ir.state.collection.interaction&&(e.role!=='player'||art.fireflies||/turtle/i.test(e.label)))return collectionMesh(e,color)
  const generated=e.id!=='scenery'&&custom.byTarget.get(e.id)
  if(generated){
   const group=new T.Group()
   group.add(fitSculpt(generated));group.scale.fromArray(e.size);scene.add(group)
   return [e,railFrame(e,group)]
  }
  if(shoulder&&e===player&&!e.assembly?.length){
   const hull=mesh(new T.SphereGeometry(.5,36,24),color)
   hull.scale.fromArray(e.size)
   hull.geometry.scale(.67,.56,1.36)
   hull.material.flatShading=false
   const canopy=mesh(new T.SphereGeometry(.5,28,18),0x132942)
   canopy.scale.set(.46,.36,.73)
   canopy.position.set(0,.2,-.07)
   canopy.material.flatShading=false
   canopy.material.roughness=.18
   hull.add(canopy)
   return [e,hull]
  }
  const obj=mesh(shapeGeometry(art.track?.rails&&e.role==='hazard'?'box':e.shape),color)
  obj.scale.fromArray(e.size)
  if(e===player){
   obj.material.emissive.set(color).lerp(new T.Color(0x68e4ff),.22)
   obj.material.emissiveIntensity=.65
  }
  if(e.role==='target'||e.role==='resource'){
   obj.material.emissive.set(color);obj.material.emissiveIntensity=.75
  }
  obj.userData.replaceable=true
  return [e,railFrame(e,obj)]
 }
 const objects=population?[]:ir.entities.map(entityMesh)
 for(const [entity,object] of objects)if(entity===player)object.traverse(o=>{o.userData.hero=true})
 // A visible stern gives even a rotationally symmetric generated hull a heading.
 // Keep this assembly separate so late geometry replacement preserves it.
 const stern=new T.Group()
 if(shoulder&&!player.assembly?.length){
  scene.add(stern)
  const part=(geometry,color,x,y,z,glow=false)=>{
   const m=mesh(geometry,color)
   if(glow){m.material.emissive.set(color);m.material.emissiveIntensity=1.6}
   stern.add(m);m.position.set(x,y,z)
   return m
  }
  const pod=new T.CylinderGeometry(.18,.24,1.4,24)
  const nozzle=new T.TorusGeometry(.176,.036,10,32)
  for(const side of [-1,1]){
   const wing=part(new T.BoxGeometry(1.12,.105,.64),0xdceaff,.66*side,0,.1)
   wing.rotation.y=-side*.42
   part(pod,0x263858,side*.89,0,.33).rotation.x=-Math.PI/2
   part(nozzle,0x71f5ff,side*.89,0,1.04,true)
   part(new T.CircleGeometry(.13,24),0x319fee,side*.89,0,1.05,true)
   part(new T.BoxGeometry(.055,.46,.38),0xff8f43,side*.89,.27,.58).rotation.x=.36
  }
  const size=Math.max(.75,Math.min(1.35,player.size[0]/2))
  stern.scale.setScalar(size)
 }
 // Frame stationary demonstrations around the live objects, not a large floor
 // plane or duplicate HUD meters. Re-evaluate after a generated move effect.
 const subjects=!player&&!population?ir.entities.filter(e=>
  e.shape!=='plane'&&!(e.role==='resource'&&ir.resources?.some(r=>r.label&&r.label===e.label))):[]
 const focusBox=new T.Box3(),point=new T.Vector3(),extent=new T.Vector3()
 const particles=new T.BufferGeometry()
 const snow=new T.Points(particles,new T.PointsMaterial({color:0xffffff,size:.065,transparent:true,opacity:.82}))
 scene.add(snow)
 if(art.fireflies){
  snow.material.color.set(0xffe580)
  snow.material.size=.09
  snow.material.blending=T.AdditiveBlending
 }
 if(layout)for(const _ of layoutChunks(layout)){}
 const layer=preview?null:artLayer({scene,objects,player,ground,sky,bound,floor,canvas,timedReveal:!!course||ir.rules?.some(r=>r.effects.some(e=>e.op==='reveal_timer'))})
 const composition=ir.state?.composition
 if(layer&&composition){
  canvas.dataset.planner='composition'
  layer.apply({type:'design',sky:composition.sky,ground:composition.ground,elements:ir.entities.map(e=>e.label)})
  layer.apply({type:'cast',groups:ir.entities.map(e=>({id:e.id,ids:[e.id]}))})
  for(const e of ir.entities)for(const part of e.assembly||[])layer.apply({type:'part',initial:true,part:{...part,group:e.id}})
 }

 for(const event of art.construction||[])layer?.apply(event)
 const followHeading=spring(13),zoom=spring(5)
 const follow=[spring(18),spring(18),spring(18)]
 let previousTime,wonAt
 canvas.dataset.physics='camera springs'
 const center=new T.Vector3(),reduced=matchMedia('(prefers-reduced-motion: reduce)').matches
 const fog=new T.FogExp2()
 let inspection,closed=false
 async function watch(options){
  if(window.gridLaunchURL||document.querySelector('script[data-account]')||preview||population||art.navigation||ir.state?.comparison||ir.state?.track||!objects.length)return
  try{
   const {liveInspection}=await import('./world-vision.js')
   if(closed||options.signal.aborted)return
   inspection=liveInspection({renderer,scene,camera,objects,bound,floor,ir})
   inspection.start(options)
  }catch{canvas.dataset.vision='unavailable'}
 }
 function draw(s){
  const {rt,night,yaw,first}=s
  // The simulation stops at victory. Keep visual machinery running independently.
  if(rt.status!=='won'||reduced)wonAt=undefined
  else wonAt??=performance.now()
  const visualTime=s.time+(wonAt===undefined?0:(performance.now()-wonAt)/1000)
  setting?.tick(visualTime,rt.status==='won',reduced)
  if(water){
   const fraction=(rt.resources?.countdown??1)/(ir.resources?.find(r=>r.id==='countdown')?.max||1)
   water.position.y=.045+.21*fraction
   if(!reduced){
    const p=water.geometry.attributes.position
    for(let i=0;i<p.count;i++)p.setZ(i,.032*Math.sin(p.getX(i)*2+s.time*1.7)*Math.cos(p.getY(i)*3-s.time))
    p.needsUpdate=true;water.geometry.computeVertexNormals()
   }
  }
  const dark=s.dark&&!rt.state.wallsVisible
  if(landmark)landmark.visible=!dark
  custom.tick(reduced||document.documentElement.classList.contains('lessMotion')?0:s.time)
  sky.visible=ground.visible=!dark
  sky.material.uniforms.night.value=+night
  scene.background=new T.Color(0x02040c)
  fog.color.set(night?0x333964:0xffd4b8);fog.density=dark?5:(s.fog?.042:.014)*Math.min(1,16/bound)
  scene.fog=fog
  if(art.navigation){
   sky.visible=false
   fog.color.set(night?0x152538:0x9eb8c3)
   fog.density=s.fog?.069:.012
   scene.background.copy(fog.color)
  }
  sun.intensity=night?(art.light?1.15:.35):2.2;hemi.intensity=night?(art.light?1.18:.65):1.8
  for(const [e,obj] of objects){
   const live=rt.entities[e.id]
   obj.visible=live.active&&live.valid&&!dark&&!(first&&e===player)
   obj.position.fromArray(live.position)
   tickFeature(obj,e,live,s,reduced,visualTime)
   if(obj.userData.constructed&&e===player){
    obj.rotation.y=yaw
    obj.userData.animateSubject?.(obj,(reduced||document.documentElement.classList.contains('lessMotion'))?0:visualTime)
   }
   if(!reduced&&composition){
    const motion=composition.motions[e.id]
    if(motion==='spin')obj.rotation.y=visualTime*1.4
    if(motion==='bob')obj.position.y+=.16*Math.sin(visualTime*2)
   }
   if(art.navigation){
    if(e.role==='player'){
     obj.rotation.y=yaw
     if(!reduced)obj.rotation.z=.024*Math.sin(1.9*s.time)
    }
    if(e.role==='hazard')obj.visible&&=!!rt.state.wallsVisible
    if(obj.userData.lantern){
     const {lamp,halo}=obj.userData.lantern
     const phase=reduced?0:(s.time-(s.beaconAt||0))%2.4/2.4
     halo.scale.setScalar(1+phase*1.8)
     halo.material.opacity=(1-phase)**2
     lamp.material.color.setHex(phase<.24?0xfff5bc:0xb87b31)
    }
   }
   if(obj.userData.beam){
    obj.visible=!dark
    obj.userData.beam.visible=!live.active
    obj.userData.lamp.material.color.setHex(live.active?0xffaa24:0x69ffe6)
   }
   if(obj.userData.gauge){
    obj.rotation.y=yaw
    obj.userData.gauge.scale.x=(rt.resources.battery??art.activation.capacity)/art.activation.capacity
   }
   if(obj.userData.flippers){
    obj.rotation.y=yaw
    obj.userData.flippers.forEach((fin,i)=>{
     fin.rotation.y=(i?1:-1)*(.38+(reduced?0:.4*Math.sin(s.time*4)))
     fin.rotation.z=(i?1:-1)*(reduced?0:.23*Math.cos(s.time*4))
    })
   }
   if(obj.userData.star)obj.userData.star.rotation.y=yaw
   if(obj.userData.channel)obj.userData.channel.material.color.setHex(rt.resources.score===obj.userData.channelGoal?0xffee67:0x71fff1)
   if(obj.userData.wings){
    obj.rotation.y=yaw
    if(!reduced)obj.userData.wings.forEach((wing,i)=>wing.rotation.z=(i?1:-1)*(.4+.3*Math.sin(s.time*24)))
   }
   if(obj.userData.beacon)obj.userData.beacon.visible=rt.status==='won'
   if(obj.userData.spark&&!reduced){
    const {spark,ring}=obj.userData.spark
    ring.position.y=spark.position.y=.35+.09*Math.sin(s.time*2+e.position[0])
    spark.rotation.y=s.time
   }
   if(e.metric&&Number.isFinite(rt.resources[e.metric])){
    const value=rt.resources[e.metric]
    const peak=Math.max(1,...Object.values(rt.resources).map(Math.abs))
    obj.scale.y=.35+4*Math.abs(value)/peak
    obj.position.y=floor+obj.scale.y/2
   }
   if(shoulder&&e===player){
    obj.rotation.y=yaw
    stern.visible=obj.visible
    stern.position.copy(obj.position)
    stern.rotation.y=yaw
   }
  }
  layer?.tick(rt,yaw,s.time,reduced)
  if(player)center.fromArray(rt.entities[player.id].position)
  else center.set(0,floor+1,0)
  if(field){
   field(reduced?0:s.time,center)
   if(art.roam.flowers){
    fog.density=.051
    ground.position.x=Math.round(center.x/12)*12
    ground.position.z=Math.round(center.z/12)*12
   }
  }
  const dt=s.time-previousTime
  previousTime=s.time
  const snap=first||reduced||document.documentElement.classList.contains('lessMotion')
  if(player)for(let i=0;i<3;i++)center.setComponent(i,follow[i](center.getComponent(i),dt,snap))
  const detailed=player&&!first&&!shoulder&&objects.some(([e,m])=>e===player&&m.userData.constructed)
  const close=zoom(detailed?Math.min(1,camera.aspect):0,dt,snap)
  const dist=player?(first?0:6-close*2.15):bound*1.35
  if(s.isometric&&!first){
   const isoDist=player?13.5:Math.max(15,bound*1.2)
   camera.position.set(center.x+isoDist,center.y+isoDist,center.z+isoDist)
   camera.lookAt(center.x,center.y+.4,center.z)
  }else if(shoulder&&!first){
   // Keep yaw continuous through full turns and ease the camera behind the ship.
   const heading=followHeading(yaw,dt,snap)
   const sin=Math.sin(heading),cos=Math.cos(heading)
   const scale=stern.scale.x,aspect=Math.min(1,camera.aspect)
   const back=4.5*scale/Math.max(.5,aspect),right=1.28*scale
   camera.position.set(center.x+back*sin+right*cos,center.y+2.05*scale,center.z+back*cos-right*sin)
   camera.lookAt(center.x-6*sin+.38*cos,center.y-1.07*scale,center.z-6*cos-.38*sin)
  }else{
   if(shoulder)followHeading(yaw,dt,true)
   camera.position.copy(center).add(new T.Vector3(Math.sin(yaw)*dist,player?(first?.5:3-close*1.28):bound,Math.cos(yaw)*dist))
   camera.lookAt(center.x-Math.sin(yaw)*3,center.y+(first?.35:.85-close*.38),center.z-Math.cos(yaw)*3)
  }
  if(!s.isometric&&detailed&&!course&&!art.tunnel){
   // Shift the hero above the input bar with a slight three-quarter view.
   const back=4.35/Math.max(.68,Math.min(1,camera.aspect)),side=.82
   const sx=Math.sin(yaw),cz=Math.cos(yaw)
   camera.position.set(center.x+sx*back+side*cz,center.y+1.85,center.z+cz*back-side*sx)
   camera.lookAt(center.x-sx*3,center.y+.48,center.z-cz*3)
  }
  if(!s.isometric&&course&&!first){
   const y=1.5+(center.y-.5)*.4
   camera.position.set(center.x+Math.sin(yaw)*4.7,y+3.1,center.z+Math.cos(yaw)*4.7)
   camera.lookAt(center.x-Math.sin(yaw)*3,y-1.4,center.z-Math.cos(yaw)*3)
  }
  if(custom.count&&subjects.length){
   focusBox.makeEmpty()
   for(const e of subjects){
    const item=rt.entities[e.id]
    if(!item.active||!item.valid)continue
    point.fromArray(item.position);extent.fromArray(e.size).multiplyScalar(.5)
    focusBox.expandByPoint(point.sub(extent))
    focusBox.expandByPoint(point.fromArray(item.position).add(extent))
   }
   if(!focusBox.isEmpty()){
    focusBox.getCenter(center)
    const radius=Math.max(.72,focusBox.getSize(extent).length()/2)
    const distance=radius*2.6/Math.min(1,camera.aspect)
    camera.position.copy(center).add(point.set(Math.sin(yaw),.38,Math.cos(yaw)).multiplyScalar(distance))
    camera.lookAt(center)
   }
  }
  if(preview){
   const rail=art.tunnel
   camera.position.set(rail?0:Math.sin(yaw)*9,rail?2.4:4,rail?8:Math.cos(yaw)*9)
   camera.lookAt(0,rail?1.6:2.65,0)
   if(ir.state?.collection||art.activation){
    const radius=Math.max(6,...objects.map(([e])=>Math.hypot(e.position[0],e.position[2])))
    const scale=radius/6*Math.max(1,1/camera.aspect)
    const angle=ir.state.collection?.spots?.length===4?Math.PI/4:0
    camera.position.set(Math.sin(angle)*13*scale,12*scale,Math.cos(angle)*13*scale)
    camera.lookAt(0,.5,0)
   }else if(!rail)camera.lookAt(0,1,0)
   ground.visible=true
   sky.visible=true
  }
  district?.render(s,center)
  sky.position.copy(camera.position)
  snow.visible=!!particles.attributes.position&&(art.orbital||art.fireflies||(preview&&!art.shallows)||s.snow)&&!dark&&!reduced
  snow.position.set(center.x,center.y+7-(s.time*1.4)%14,center.z)
  if(art.fireflies)snow.position.set(Math.sin(s.time*.4),1+Math.sin(s.time*.7),Math.cos(s.time*.35))
  if(art.orbital)snow.position.copy(camera.position)
  if(!preview&&rt.status==='won'&&ir.state?.collection?.landmark){
   const [x,y,z]=rt.entities.beacon.position
   camera.position.set(x,y+1,z+8)
   camera.lookAt(x,y,z)
  }
  if(inspection)inspection.render()
  else renderer.render(scene,camera)
 }
 const finish={level:'cinematic',texture:!!art.texture,wet:!!art.wet}
 const bind=()=>register(renderer,scene,camera,null,finish)
 // The temporary construction canvas is discarded. Polish only the live world.
 let quality=preview?null:register(renderer,scene,camera,null,{level:'preview'})
 if(quality){
  const initial=quality
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
   if(!closed&&quality===initial&&initial.profile.level==='preview')initial.apply(finish)
  }))
 }
 // One construction step per frame. Retain early forms by ID when
 // the authoritative spawn plan arrives, including any layout rotation.
 const placed=new Map()
 function* reveal(role,value,rt){
  if(role==='environment')yield* layoutChunks(value)
  if(role==='geometry')applyMeshes()
  if(role==='lighting')applyLights(value)
  if(role==='draft'||role==='physics'){
   const plan=value.ir
   ir.state=plan.state??{}
   for(const resource of plan.resources??[])rt.resources[resource.id]=resource.initial
   const ordered=[...plan.entities].sort((a,b)=>Number(b.role==='player')-Number(a.role==='player'))
   const batch=Math.max(1,Math.ceil(ordered.length/12))
   for(const [i,e] of ordered.entries()){
    let pair=placed.get(e.id)
    const fresh=!pair
    if(fresh){
     pair=entityMesh(e)
     if(e.role==='player')pair[1].traverse(o=>{o.userData.hero=true})
     placed.set(e.id,pair)
     objects.push(pair)
    }
    pair[0]=e
    rt.entities[e.id]={position:e.position,active:e.active!==false,valid:true}
    canvas.dataset.constructs=String(placed.size)
    if(fresh&&(i===0||i%batch===0||i===ordered.length-1))yield e.label
   }
  }

 }
 function applyGeometry(plan){
  const next=sculpt(plan,['scenery',...ir.entities.map(e=>e.id)])
  if(!next.count)throw Error('No generated meshes')
  quality.dispose()
  custom=next
  landmark=custom.byTarget.get('scenery')
  addLandmark()
  for(const pair of objects){
   const [entity,old]=pair
   const generated=entity.id!=='scenery'&&custom.byTarget.get(entity.id)
   if(!generated)continue
   const group=new T.Group()
   group.add(fitSculpt(generated))
   group.scale.copy(old.scale)
   const replacement=railFrame(entity,group)
   if(entity===player)replacement.traverse(o=>{o.userData.hero=true})
   replacement.position.copy(old.position)
   replacement.visible=old.visible
   scene.add(replacement)
   old.removeFromParent()
   old.traverse(part=>{part.geometry?.dispose();part.material?.dispose()})
   pair[1]=replacement
  }
  quality=bind()
 }
 return {canvas,scene,camera,floor,draw,reveal,applyGeometry,layer,watch,changed(){inspection?.changed()},dispose(){
  closed=true
  inspection?.dispose()
  setting?.dispose();layer?.dispose()
  district?.dispose();quality?.dispose();windows?.dispose()
  resize.disconnect()
  scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose();if(o.isInstancedMesh)o.dispose()})
  sun.shadow.dispose();renderer.dispose();renderer.forceContextLoss();canvas.remove()
 }}
}

// The current world stays mounted underneath until the new rules pass validation.
export function previewWorld(host,art,signal,draft=[]){
 const root=document.createElement('div')
 root.className='worldPreview'
 const layers=document.createElement('div')
 layers.className='worldLayers'
 root.append(layers)
 const names={environment:'Scenery',geometry:'Geometry',lighting:'Lighting',physics:'Collisions',mechanics:'Controls'}
 const badges={}
 for(const [role,name] of Object.entries(names)){
  const badge=badges[role]=document.createElement('span')
  badge.textContent=name
  badge.className='pending'
  badge.ariaLabel=name+' pending'
  layers.append(badge)
 }
 const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches||document.documentElement.classList.contains('lessMotion')
 const rt={state:{},entities:Object.create(null),resources:Object.create(null)}
 const outputs={}
 const count=document.createElement('span')
 layers.append(count)
 const current=document.createElement('span')
 current.className='construct'
 layers.append(current)
 let view,frame,disposed=false,lastDraw=-Infinity
 let queue=Promise.resolve(),wake
 const start=performance.now()
 function draw(){
  const time=reduced?0:(performance.now()-start)/1000
  view.draw({time,rt,yaw:.15*Math.sin(time*.25),night:!!art.night,fog:art.fog})
 }
 function animate(now){
  // Leave GPU time for local inference. New layers still draw immediately.
  if(now-lastDraw>=100){draw();lastDraw=now}
  if(!reduced)frame=requestAnimationFrame(animate)
 }
 function dispose(){
  if(disposed)return
  disposed=true
  signal.removeEventListener('abort',dispose)
  cancelAnimationFrame(frame)
  wake?.()
  root.remove()
  view?.dispose()
 }
 signal.addEventListener('abort',dispose,{once:true})
 // Bound the wait for background tabs where animation frames are throttled.
 function nextFrame(){
  if(document.hidden)return
  return new Promise(resolve=>{
   const id=requestAnimationFrame(done),timer=setTimeout(done,120)
   function done(){
    clearTimeout(timer);cancelAnimationFrame(id);wake=null;resolve()
   }
   wake=done
  })
 }
 async function construct(role,value){
  if(disposed||signal.aborted)return
  if(!view){
   host.append(root)
   view=sceneFor(root,{title:'World preview',entities:[],state:{groundY:0}},art,null,outputs,true)
   view.canvas.ariaLabel='Live world preview'
   view.canvas.tabIndex=-1
   if(!reduced)frame=requestAnimationFrame(animate)
  }
  if(role!=='draft')outputs[role]=value
  for(const label of view.reveal(role,value,rt)){
   const n=view.canvas.dataset.constructs
   if(n)count.textContent=n+(n==='1'?' object':' objects')
   current.textContent=label||names[role]
   draw()
   await nextFrame()
   if(disposed||signal.aborted)return
  }
  if(role!=='draft'){
   badges[role].className='ready'
   badges[role].ariaLabel=names[role]+' ready'
   view.canvas.dataset.layers=Object.keys(outputs).join(' ')
  }
  current.textContent=''
  draw()
  await nextFrame()
 }
 function show(role,ready){
  queue=queue.then(()=>construct(role,ready[role]))
  return queue
 }
 if(draft.length){
  const collection={spots:draft.filter(e=>e.role==='target').map(e=>e.id),destination:draft.find(e=>e.id==='delivery')?.id}
  queue=construct('draft',{ir:{state:{collection},entities:draft}})
  queue.catch(()=>{}) // propagated through the first queued worker
 }
 return {dispose,show}
}
