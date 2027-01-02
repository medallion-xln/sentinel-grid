import {facialControls,performance as celestePerformance} from './acting.js'
import * as T from 'three'
import {GLTFLoader} from '/warehouse/gltf.js'

// Import self-contained production assets. External references cannot initiate requests.
export async function castRig(spec){
 const loader=new GLTFLoader(new T.LoadingManager())
 loader.manager.setURLModifier(url=>{
  if(!/^blob:|^data:/.test(url))throw Error('Use an embedded GLB without external references.')
  return url
 })
 const data=spec.cast==='celeste'?await (await fetch('/studio/celeste.glb')).arrayBuffer():spec.buffer
 if(!data||new DataView(data).getUint32(0,true)!==0x46546c67)throw Error('Expected a binary GLB.')
 const {scene,animations}=await loader.parseAsync(data,'')
 const model=new T.Group(),bounds=new T.Box3().setFromObject(scene)
 const height=bounds.getSize(new T.Vector3()).y
 if(!Number.isFinite(height)||height<=0)throw Error('Empty production model.')
 const scale=7.1/height,center=bounds.getCenter(new T.Vector3())
 const pivot=new T.Group()
 pivot.scale.setScalar(scale);pivot.position.copy(center).multiplyScalar(-scale);pivot.add(scene);model.add(pivot)
 const mixer=new T.AnimationMixer(scene),face=[],assets=new Set()
 if(animations.length)mixer.clipAction(animations[0]).play()
 scene.traverse(o=>{
  if(o.isMesh){
   assets.add(o.geometry)
   for(const m of [].concat(o.material)){
    assets.add(m)
    for(const v of Object.values(m))if(v?.isTexture)assets.add(v)
   }
  }
  if(o.skeleton)assets.add(o.skeleton)
  if(spec.cast!=='celeste')return
  facialControls(T,o)
  if(o.morphTargetDictionary)face.push(o)
 })
 const perform=celestePerformance()
 const walk=spec.cast==='celeste'&&!animations.length?celesteWalk(scene,model):null
 return {model,tick(t){
  if(animations.length)mixer.setTime(t)
  const act=perform(t,model.userData)
  walk?.(act,t)
  for(const o of face){
   for(const [name,index] of Object.entries(o.morphTargetDictionary)){
    if(name in act.weights)o.morphTargetInfluences[index]=act.weights[name]
   }
  }
 },dispose(){mixer.stopAllAction();assets.forEach(o=>o.dispose())}}
}

// Capture bind transforms in character space, including the imported pivot scale.
// A delta below rotates a whole segment relative to its original orientation.
function celesteWalk(scene,model){
 model.updateMatrixWorld(true)
 const V=T.Vector3,Q=T.Quaternion,bones=new Map()
 scene.traverse(o=>{
  if(o.isBone)bones.set(o.name.replace(/[._]/g,'').toLowerCase(),o)
 })
 const rotation=(pitch=0,yaw=0,roll=0)=>new Q().setFromEuler(new T.Euler(pitch,yaw,roll,'YXZ'))
 function joint(name){
  const bone=bones.get(name),bind=bone.getWorldQuaternion(new Q())
  const base=bone.parent.getWorldQuaternion(new Q()).invert()
  return {at:bone.getWorldPosition(new V()),pose(delta,parent){
   bone.quaternion.copy(base)
   if(parent)bone.quaternion.multiply(parent.clone().invert())
   bone.quaternion.multiply(delta).multiply(bind)
  }}
 }
 const pelvis=joint('hips'),spine=joint('spine'),neck=joint('neck'),head=joint('head')
 const hips=bones.get('hips'),origin=hips.position.clone()
 const local=new T.Matrix3().setFromMatrix4(hips.parent.matrixWorld).invert()
 const limbs=[1,-1].map(k=>{
  const [thigh,shin,foot,arm,elbow,hand]=['thigh','shin','foot','upperarm','forearm','hand'].map(n=>joint(n+(k>0?'l':'r')))
  const upper=shin.at.clone().sub(thigh.at),lower=foot.at.clone().sub(shin.at)
  return {k,thigh,shin,foot,arm,elbow,hand,a:upper.length(),b:lower.length(),upper:upper.normalize(),lower:lower.normalize()}
 })
 model.userData.celesteMotion=true
 const leg=model.userData.legLength=limbs[0].thigh.at.y-limbs[0].foot.at.y
 let last=0,gesture=0,weight=0,lean=0,slope=0,sprintBlend=0,poseBlend=0
 return (act,t)=>{
  const body=model.userData,g=body.gait
  const dt=Math.min(.12,Math.max(0,t-last));last=t
  const swing=g?.swing||0,sway=g?.sway||0,jump=g?.jump||0
  weight+=((g?.weight||0)-weight)*(1-Math.exp(-11*dt))
  gesture+=(act.gesture-gesture)*(1-Math.exp(-10*dt))
  lean+=((body.turnLean||0)-lean)*(1-Math.exp(-7*dt))
  slope+=((body.stairSlope||0)-slope)*(1-Math.exp(-9*dt))
  sprintBlend+=((body.runBlend??(body.sprinting?1:0))-sprintBlend)*(1-Math.exp(-10*dt))
  const pose=body.actionPose||null
  poseBlend+=((pose?1:0)-poseBlend)*(1-Math.exp(-8*dt))
  const upStair=Math.max(0,slope),downStair=Math.max(0,-slope)
  const idle=(1-weight)*(1-jump)
  const settle=idle*Math.tanh(1.6*Math.sin(1.17*t+.38*Math.sin(.58*t)))
  const shift=.078*sway+.072*settle
  const twist=-.147*swing*(1+.25*sprintBlend)+.041*sway+.045*settle
  const roll=.057*sway+.045*settle
  const hipTurn=rotation(0,twist,roll)
  const drop=leg*(.025+.08*swing*swing+.009*sway*sway+.008*idle*Math.sin(2.34*t)+.09*jump+.045*downStair+.025*sprintBlend)
  // Fold at the hips and knees on impact, keeping the feet planted.
  const stagger=body.stagger||0
  const offset=new V(leg*shift,-drop-leg*.36*stagger,0)
  // At heel strike, lower the pelvis just enough to avoid overextending
  // either leg. This also covers the slight overshoot during toe-off.
  for(const {k,thigh,foot,a,b} of limbs){
   const step=g?.[k]
   const hip=thigh.at.clone().sub(pelvis.at).applyQuaternion(hipTurn).add(pelvis.at).add(offset)
   const dx=foot.at.x-k*leg*.073*weight-hip.x
   const dz=foot.at.z+leg*(step?.forward||0)-hip.z
   const reach=Math.sqrt(Math.max(0,(a+b)**2-dx*dx-dz*dz))
   offset.y-=Math.max(0,hip.y-foot.at.y-leg*((step?.lift||0)+(step?.ground||0))-reach)
  }
  hips.position.copy(origin).add(offset.clone().applyMatrix3(local))
  pelvis.pose(hipTurn)
  // Keep the gaze steadier than the rib cage. Lean naturally on stairs, sprints, study, and celebrations.
  const celebrate=pose==='celebrate'?poseBlend:0
  const study=pose==='study'||pose==='coffee'?poseBlend:0
  const torso=rotation(
   .085*weight+.14*jump+.15*upStair-.06*downStair+.24*sprintBlend+.66*stagger+act.breath+.058*gesture+.09*study-.07*celebrate,
   .152*swing*(1+.2*sprintBlend)-.026*sway+.19*act.turn-.16*gesture+.09*lean,
   -.065*sway-.057*settle-.12*lean+.023*gesture)
  spine.pose(torso,hipTurn)
  const collar=rotation(.04*weight-.08*upStair+act.nod*.35+.12*study-.08*celebrate,.065*swing+.46*act.turn,act.tilt*.38-.025*sway-.055*lean)
  neck.pose(collar,torso)
  head.pose(rotation(act.nod+.013*sway+.14*study-.12*celebrate,act.turn+.03*swing+.16*lean,act.tilt-.027*lean),collar)
  for(const {k,thigh,shin,foot,arm,elbow,hand,a,b,upper,lower} of limbs){
   const step=g?.[k],rawLift=step?.lift||0,forward=(step?.forward||0)*(1-.15*upStair)
   const lift=rawLift*(1+.65*upStair+.28*sprintBlend)
   const hip=thigh.at.clone().sub(pelvis.at).applyQuaternion(hipTurn).add(pelvis.at).add(offset)
   const target=foot.at.clone()
   target.z+=leg*forward
   target.y+=leg*(lift+(step?.ground||0))
   target.x-=k*leg*.073*weight
   // Two-link solve with a forward knee pole. During stance the ankle
   // stays on the floor while the pelvis translates and turns above it.
   const axis=target.sub(hip),d=Math.min(a+b-.002,axis.length())
   axis.normalize()
   const along=(a*a-b*b+d*d)/(2*d)
   const pole=new V(.045*k,0,1)
   pole.addScaledVector(axis,-pole.dot(axis)).normalize()
   const knee=axis.clone().multiplyScalar(along).addScaledVector(pole,Math.sqrt(Math.max(0,a*a-along*along)))
   const thighTurn=new Q().setFromUnitVectors(upper,knee.clone().normalize())
   const shinTurn=new Q().setFromUnitVectors(lower,axis.multiplyScalar(d).sub(knee).normalize())
   thigh.pose(thighTurn,hipTurn);shin.pose(shinTurn,thighTurn)
   foot.pose(rotation(lift*(.53-1.19*Math.tanh(6*forward))+.19*jump-.22*upStair*rawLift+.12*downStair,.042*k),shinTurn)
   const beat=k*(.95*swing*(1+.85*sprintBlend)+.27*sway),wave=k<0?gesture:0
   const cheerArm=celebrate*(-1.55+.18*Math.sin(t*7+k))
   const studyArm=study*(k<0?-.78:-.52)
   const push=.41*beat+.08+act.breath-.68*wave+.046*settle+cheerArm+studyArm
   const spread=k*(-.425+.47*jump+.38*wave+.03*beat+.019*Math.sin(t*2+k)+.52*celebrate)
   const shoulder=torso.clone().multiply(rotation(push,0,spread))
   const forearm=shoulder.clone().multiply(rotation(-.25-.22*Math.max(0,-beat)-.37*jump-.88*sprintBlend-1.05*wave-.95*study-.35*celebrate+.06*k*sway))
   const wrist=forearm.clone().multiply(rotation(.085*k*sway+.12*wave,.09*k,.065*beat))
   arm.pose(shoulder,torso);elbow.pose(forearm,shoulder);hand.pose(wrist,forearm)
  }
 }
}
