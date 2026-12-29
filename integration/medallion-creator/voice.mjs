import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {tmpdir,homedir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const execute=promisify(execFile)
const weights=join(homedir(),'Library/Application Support/Sentinel Studio/models/ggml-tiny.en-q5_1.bin')
let busy=false
export async function dictate(req,res){
 if(busy)return res.writeHead(429).end()
 const data=[]
 let size=0
 for await(const chunk of req){
  size+=chunk.length
  if(size>32*32000)return res.writeHead(413).end()
  data.push(chunk)
 }
 if(size<8000||size%2)return res.writeHead(400).end()
 if(busy)return res.writeHead(429).end()
 busy=true
 let folder
 try{
  folder=await mkdtemp(join(tmpdir(),'milo-'))
  const path=join(folder,'input.wav')
  const header=Buffer.alloc(44)
  header.write('RIFF');header.writeUInt32LE(size+36,4);header.write('WAVEfmt ',8)
  header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22)
  header.writeUInt32LE(16000,24);header.writeUInt32LE(32000,28)
  header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(size,40)
  await writeFile(path,Buffer.concat([header,...data]),{mode:0o600})
  const {stdout}=await execute('/opt/homebrew/bin/whisper-cli',['-m',weights,'-nt','-np','-f',path],{timeout:30000})
  const text=stdout.trim().replaceAll('[BLANK_AUDIO]','').replace(/\s+/g,' ').trim()
  res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({text}))
 }finally{busy=false;if(folder)await rm(folder,{recursive:true,force:true})}
}

// The in-app browser may expose no local synthesis voices. Render on the
// host and return audio to the requesting tab, never to the system speaker.
let reading=false
export async function narrate(input,res){
 if(reading)return res.writeHead(429).end()
 if(typeof input?.text!=='string'||!input.text.trim()||input.text.length>12000)return res.writeHead(400).end()
 reading=true
 let folder
 try{
  folder=await mkdtemp(join(tmpdir(),'milo-voice-'))
  const file=join(folder,'speech.txt'),audio=join(folder,'speech.wav')
  const plain=input.text.replace(/[\[\]*#`]/g,' ').replace(/https?:\/\/\S+/g,'link')
  await writeFile(file,plain,{mode:0o600})
  await execute('/usr/bin/say',['-f',file,'-o',audio,'--file-format=WAVE','--data-format=LEI16@22050'],{timeout:35000})
  const data=await readFile(audio)
  res.writeHead(200,{'Content-Type':'audio/wav','Content-Length':data.length}).end(data)
 }finally{reading=false;if(folder)await rm(folder,{recursive:true,force:true})}
}
