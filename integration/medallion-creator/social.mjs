import {advise} from '../../platform/game-agnostic/src/neural/sentinel-grid-v011-advisor.mjs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs'

// Profile IDs advertised on /u/medallionxln and /u/dwaynekshrn.
// Always use the guest window. Never follow links from a post or send cookies.
const origin='https://medallionxln.com/api/posts/'
const profiles=[11,2]
const number=x=>{
 if(!/^\d+$/.test(String(x))||!Number.isSafeInteger(+x))throw Error('Invalid counter')
 return +x
}
async function get(path){
 const res=await fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(8000)})
 if(!res.ok)throw Error('Feed unavailable')
 return res.json()
}
const clean=s=>String(s??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()
function topic(s){
 for(const [pattern,label] of [[/deal lounge|championship/i,'Deal Lounge'],[/\bXLN\b|token|wallet/i,'XLN'],[/collab|partner/i,'collaboration'],[/video|film/i,'video'],[/music|song/i,'music'],[/\bAI\b|agent/i,'AI'],[/post|feed|comment/i,'community posts']])
  if(pattern.test(s))return label
 return 'creator work'
}
async function rows(read,path){
 const data=await read(path)
 if(data.success!==true||!Array.isArray(data.data))throw Error('Missing data')
 return data
}
export async function observe(read=get){
 const posts=new Map()
 for(const user of profiles){
  const feed=await rows(read,'list.php?user_id='+user)
  for(const p of feed.data.slice(0,2)){
   const id=number(p.id)
   if(!id||number(p.user_id)!==user||p.repost_of||posts.has(id))continue
   const text=clean(p.content)
   const format=/video/i.test(p.media_type)?'video':/image|photo/i.test(p.media_type)?'image':p.media_url?'media':text.length<=140?'short text':'long text'
   const thread=await rows(read,'comments.php?post_id='+id)
   const comments=number(thread.total)
   if(thread.data.length>comments||(!thread.data.length&&comments))throw Error('Incomplete comments')
   const sample=new Map()
   for(const c of thread.data){
    if(number(c.post_id)!==id)throw Error('Invalid thread')
    sample.set(number(c.id),clean(c.content))
   }
   const replies=[...sample.values()]
   posts.set(id,{id,user,format,topic:topic(text),excerpt:text.slice(0,105),date:String(p.created_at||'').slice(0,10),
    likes:number(p.like_count),reposts:number(p.repost_count),comments,sampled:sample.size,
    questions:replies.filter(s=>/[?？]/.test(s)).length,
    requests:replies.filter(s=>/\b(how|tutorial|show|explain|demo)\b/i.test(s)).length})
  }
 }
 return [...posts.values()].sort((a,b)=>a.id-b.id)
}

// Refit a Beta(1,1) model over the current unique posts. Replacements,
// removals and unlikes are reversible. Repeated reads add no observations.
export function learn(posts,previous={},at=Date.now()){
 const total={posts:posts.length,likes:0,comments:0,reposts:0}
 const formats={}
 for(const p of posts){
  for(const k of ['likes','comments','reposts'])total[k]+=p[k]
  const group=formats[p.format]??={n:0,hits:0}
  group.n++
  if(p.likes+p.comments+p.reposts)group.hits++
 }
 const evidence=posts.map(p=>{
  const {hits,n}=formats[p.format]
  return {...p,estimate:(hits+1)/(n+2),interest:(p.questions+p.requests)/(2*Math.max(1,p.sampled))}
 })
 const decision=posts.length?advise('social',[evidence]):null
 const pick=evidence.find(p=>p.id===decision?.ranked[0].id)
 const signature=JSON.stringify(evidence.map(({excerpt,date,...features})=>features))
 const history=previous.history??[]
 const event={at,total,pick:pick?.id,estimate:pick?.estimate}
 return {at,total,formats,evidence,decision,pick,signature,
  history:signature===previous.signature?history:[event,...history].slice(0,30)}
}

export function guidance(state){
 if(!state?.fresh||!state.pick)return ''
 const {pick:p,total:t,decision,formats}=state
 return `Public Medallion XLN sample only: ${t.posts} posts, ${t.likes} likes, ${t.comments} comments, ${t.reposts} reposts. Sentinel Grid v0.1.1 suggests: ${decision.ranked[0].label} on ${p.topic} (post #${p.id}, ${p.questions} question marks in separate comments, ${p.requests} possible requests among ${p.sampled} sampled comments). ${formats[p.format].hits} of ${formats[p.format].n} ${p.format} posts had engagement. Use as a tentative creative direction when relevant and the user leaves it open. Never infer causality, quote unseen content or override creator instructions.`
}

let snapshot={},error=false,timer
const folder=process.env.STUDIO_DATA||join(homedir(),'Library','Application Support','Sentinel Studio')
const file=join(folder,'milo-signals.json')
export function current(){
 const fresh=!error&&Date.now()-snapshot.at<95000
 const {signature,...data}=snapshot
 return {...data,fresh,status:fresh?'Connected':error?'Sync failed':snapshot.at?'Stale':'Connecting'}
}
async function sync(){
 try{
  const next=learn(await observe(),snapshot)
  if(next.signature!==snapshot.signature){
   mkdirSync(folder,{recursive:true})
   writeFileSync(file+'.tmp',JSON.stringify({signature:next.signature,history:next.history}),{mode:0o600})
   renameSync(file+'.tmp',file)
  }
  snapshot=next
  error=false
 }catch{error=true}
 finally{timer=setTimeout(sync,error?120000:30000);timer.unref()}
}
export function startSocial(){
 if(timer)return
 timer=true
 try{snapshot=JSON.parse(readFileSync(file,'utf8'))}catch{}
 sync()
}
