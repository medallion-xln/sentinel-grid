const width=960,origin=18
const index=(x,z)=>(480+Math.round(z*4))*width+480+Math.round(x*4)
const X=i=>(i%width-480)/4,Z=i=>((i/width|0)-480)/4
export function paths(walls,base){
 const open=new Uint8Array(walls.length),queue=new Int32Array(walls.length)
 const dirs=[1,-1,width,-width]
 for(let j=2;j<958;j++)for(let k=2;k<958;k++){
  const i=j*width+k
  if(!walls[i]&&!walls[i-1]&&!walls[i+1]&&!walls[i-width]&&!walls[i+width])open[i]=1
 }
 function flood(start,prev){
  let end=1;queue[0]=start;prev[start]=start
  for(let h=0;h<end;h++){
   const i=queue[h]
   for(const d of dirs)if(open[i+d]&&!prev[i+d]&&(!base||Math.abs(base[i]-base[i+d])<=22)){queue[end++]=i+d;prev[i+d]=i}
  }
  return end
 }
 const reachable=new Int32Array(open.length),start=index(0,origin)
 open[start]=1
 const count=flood(start,reachable),points=queue.slice(0,count)
 function closest(x,z,others=[]){
  let best=Infinity,spot
  for(const i of points){
   const dist=(X(i)-x)**2+(Z(i)-z)**2
   if(dist<best&&others.every(n=>(X(i)-n.x)**2+(Z(i)-n.z)**2>12)){best=dist;spot=i}
  }
  return spot
 }
 return {closest,reachable,route(goal){const prev=new Int32Array(open.length);flood(goal,prev);return prev}}
}

export {index,X,Z,width,origin}

// Stay on the current storey, including where stairs cross other floors.
export function terrain(bytes){
 const n=width**2,base=bytes.slice(0,n),stairs=new Uint16Array(bytes.slice(n,9*n).buffer),deck=bytes.slice(9*n)
 function sample(x,z,previous,nav,stepMax=28){
  const i=index(x,z),sx=960+Math.round(x*8),sz=960+Math.round(z*8)
  const h=sx>=0&&sx<1920&&sz>=0&&sz<1920?stairs[sz*1920+sx]:0
  if(h&&Math.abs(h-previous)<=stepMax)return h
  if(deck[i]&&Math.abs(deck[i]*10-previous)<=stepMax)return deck[i]*10
  if(nav.reachable[i]&&Math.abs(base[i]-previous)<=stepMax)return base[i]
  return null
 }
 function surfaceCm(x,z,refCm=0){
  const i=index(x,z),sx=960+Math.round(x*8),sz=960+Math.round(z*8)
  const h=sx>=0&&sx<1920&&sz>=0&&sz<1920?stairs[sz*1920+sx]:0
  if(h&&(refCm===0||Math.abs(h-refCm)<=45))return h
  if(deck[i]&&refCm>60&&Math.abs(deck[i]*10-refCm)<=45)return deck[i]*10
  return base[i]||0
 }
 return {base,stairs,deck,sample,surfaceCm}
}

// Retain the same chain of waypoints through small steering corrections.
export function guidance(nav){
 let field,path=[],last
 return (target,x,z)=>{
  if(last!==target){field=nav.route(target.i);last=target;path=[]}
  let i=index(x,z)
  if(!field[i])i=nav.closest(x,z)
  // Snap back to the existing line when within one clear metre.
  for(let j=0;j<Math.min(10,path.length);j++){
   const dx=X(path[j])-x,dz=Z(path[j])-z
   if(Math.hypot(dx,dz)>1||path.includes(i))continue
   if([.25,.5,.75].every(f=>nav.reachable[index(x+dx*f,z+dz*f)]))return path.slice(j)
  }
  const at=path.indexOf(i)
  if(at>=0)path.splice(0,at)
  else{
   const prefix=[]
   while(i!==target.i&&!path.includes(i)){prefix.push(i);i=field[i]}
   path=prefix.concat(i===target.i?[i]:path.slice(path.indexOf(i)))
  }
  return path
 }
}

export function campusMap(hud,nav,ground,goals){
 const map=document.createElement('canvas'),ctx=map.getContext('2d')
 map.width=map.height=480
 map.setAttribute('aria-label','Campus map. Gold objective, mint entrances, white player. North is up.')
 const panel=document.createElement('div')
 panel.className='campusMap'
 const legend=document.createElement('span')
 legend.textContent='▪ Entrance';legend.style.color='#80ffdf'
 panel.append(map,'◆ Objective   ',legend)
 hud.append(panel)
 const plan=document.createElement('canvas')
 plan.width=plan.height=width
 const pen=plan.getContext('2d'),pixels=pen.createImageData(width,width)
 for(let i=0;i<nav.reachable.length;i++){
  const rgb=ground.base[i]?0x527482:nav.reachable[i]?0x173e46:0x09232f
  pixels.data.set([rgb>>16,rgb>>8&255,rgb&255,255],i*4)
 }
 pen.putImageData(pixels,0,0)
 const doors=Object.entries(goals).filter(([, [x,y]])=>{
  const i=nav.reachable[index(x,-y)]?index(x,-y):nav.closest(x,-y)
  return ground.base[i]>=85&&Math.hypot(X(i)-x,Z(i)+y)<.6
 })
 map.title=doors.map(([name])=>name).join(' · ')
 map.dataset.entrances=doors.length
 let prev='',wide=false
 map.onclick=()=>{wide=!wide;prev=''}
 return (x,z,yaw,target,path)=>{
  const key=[index(x,z),Math.round(yaw*25),target.id,path.length].join('/')
  if(prev===key)return
  prev=key
  let left=x,right=x,top=z,bottom=z
  for(const i of path){
   left=Math.min(left,X(i));right=Math.max(right,X(i))
   top=Math.min(top,Z(i));bottom=Math.max(bottom,Z(i))
  }
  const span=wide?240:Math.max(44,right-left+20,bottom-top+20)
  const cx=wide?0:(left+right)/2,cz=wide?0:(top+bottom)/2
  const px=a=>240+(a-cx)*480/span,pz=a=>240+(a-cz)*480/span
  ctx.fillStyle='#09232f';ctx.fillRect(0,0,480,480)
  ctx.drawImage(plan,px(-120),pz(-120),240*480/span,240*480/span)
  ctx.fillStyle='#80ffdf'
  for(const [,[a,b]] of doors)ctx.fillRect(px(a)-6,pz(-b)-6,12,12)
  ctx.beginPath();ctx.moveTo(px(x),pz(z))
  for(const i of path)ctx.lineTo(px(X(i)),pz(Z(i)))
  ctx.strokeStyle='#ffcf57';ctx.lineWidth=7;ctx.lineJoin='round';ctx.stroke()
  ctx.save();ctx.translate(px(target.x),pz(target.z));ctx.rotate(Math.PI/4)
  ctx.fillStyle='#ffcf57';ctx.fillRect(-13,-13,26,26);ctx.restore()
  ctx.fillStyle='white';ctx.font='bold 26px system-ui';ctx.fillText('N',434,39)
  ctx.save();ctx.translate(px(x),pz(z));ctx.rotate(-yaw)
  ctx.beginPath();ctx.moveTo(0,-19);ctx.lineTo(14,14);ctx.lineTo(0,9);ctx.lineTo(-14,14);ctx.closePath()
  ctx.strokeStyle='#082639';ctx.lineWidth=4;ctx.stroke();ctx.fill();ctx.restore()
 }
}
