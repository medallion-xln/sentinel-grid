import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import {appendMotionBricksToFilmFrame} from './motion-bricks.mjs'
import {simulateCinemaPhysics,appendJoltBodiesToFilmFrame} from './jolt-physics-world.mjs'

let busy=false
const script=fileURLToPath(new URL('./film.py',import.meta.url))
const numbers=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(v=>Number.isFinite(v)&&Math.abs(v)<=100000)
export function validFrame(f){
 if(!f||!numbers(f.camera,16)||!numbers(f.projection,16)||!numbers(f.sky,3)||!Number.isFinite(f.aspect)||f.aspect<.2||f.aspect>6)return false
 if(!Array.isArray(f.meshes)||!f.meshes.length||f.meshes.length>1800||!Array.isArray(f.geometry)||f.geometry.length>1800)return false
 let total=0
 for(const g of f.geometry){
  if(!g||!Array.isArray(g.v)||!g.v.length||g.v.length%3||!numbers(g.v,g.v.length)||!Array.isArray(g.i)||g.i.length%3||
     !g.i.every(i=>Number.isInteger(i)&&i>=0&&i<g.v.length/3))return false
  total+=g.v.length+g.i.length
 }
 let triangles=0
 return total<=1500000&&f.meshes.every(m=>m&&Number.isInteger(m.g)&&f.geometry[m.g]&&
  (triangles+=f.geometry[m.g].i.length/3)<=1500000&&numbers(m.matrix,16)&&numbers(m.color,3)&&numbers(m.surface,3))
}
export async function film(frame,res){
 if(frame?.motionBrick)frame=appendMotionBricksToFilmFrame(frame,frame.motionBrick,frame.timeSec??0)
 if(frame?.joltPhysics)frame=appendJoltBodiesToFilmFrame(frame,await simulateCinemaPhysics(frame.joltPhysics))
 if(!validFrame(frame))return res.writeHead(400).end('Scene exceeds film limits or has invalid geometry.')
 if(busy)return res.writeHead(429).end('A film frame is already rendering.')
 busy=true
 let dir
 const job=new AbortController()
 res.once('close',()=>job.abort())
 try{
  dir=await mkdtemp(join(tmpdir(),'milo-film-'))
  await writeFile(join(dir,'frame.json'),JSON.stringify(frame))
  const blender=process.env.BLENDER_BIN||(process.platform==='darwin'?'/Applications/Blender.app/Contents/MacOS/Blender':'blender')
  await promisify(execFile)(blender,['-b','--factory-startup','--disable-autoexec','-t','4','--python-exit-code','1','--python',script,'--',dir],{signal:job.signal,timeout:frame.final?600000:300000,maxBuffer:4000000})
  const data=await readFile(join(dir,'film.png'))
  res.writeHead(200,{'Content-Type':'image/png'}).end(data)
 }catch(e){
  console.warn('Cycles frame',e.code,e.stdout?.slice(-600))
  if(!res.destroyed)res.writeHead(503).end('Cycles render unavailable. Check the Blender installation and scene size.')
 }finally{
  busy=false
  if(dir)await rm(dir,{recursive:true,force:true})
 }
}
