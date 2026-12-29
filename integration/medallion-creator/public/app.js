const $=id=>document.getElementById(id)
const icons=()=>window.lucide?.createIcons()
const icon=name=>{const el=document.createElement('i');el.dataset.lucide=name;return el}
const labels={post:'Social post',video:'UGC video',reply:'Comment reply',chat:'Chat'}
let stage,active,speaking,recording,editing,timer,transcribing=false,voiceOn=false
const key='medallion-creator-v1'
let db={messages:[],samples:[],drafts:[],voice:'',input:''}
try{Object.assign(db,JSON.parse(localStorage.getItem(key)||'{}'))}catch{notify('Browser storage unavailable')}
function notify(message){
 clearTimeout(timer);$('notice').hidden=false;$('notice').textContent=message
 timer=setTimeout(()=>$('notice').hidden=true,4000)
}
function save(){
 $('nd').textContent=db.drafts.length
 $('ns').textContent='('+db.samples.length+'/32)'
 try{localStorage.setItem(key,JSON.stringify(db));return true}
 catch{notify('Storage is full. Changes will only last until this page closes.');return false}
}
function mode(name){
 $('status').textContent=name;stage?.set(name)
}
function node(tag,txt,cls){
 const el=document.createElement(tag)
 if(txt!=null)el.textContent=txt
 if(cls)el.className=cls
 return el
}
function action(text,fn){
 const b=node('button',text);b.type='button';b.onclick=fn;return b
}
function tab(page){
 for(const b of document.querySelectorAll('nav button')){
  b.setAttribute('aria-pressed',b.dataset.page===page)
  $(b.dataset.page).hidden=b.dataset.page!==page
 }
 if(page==='drafts')library()
 if(page==='train')lessons()
 if(page==='chat')bottom()
}
for(const b of document.querySelectorAll('nav button'))b.onclick=()=>tab(b.dataset.page)
function bottom(){const t=$('thread');t.scrollTop=t.scrollHeight}
const player=new Audio()
function stopVoice(){
 if(!speaking)return
 speaking.abort();speaking=null
 player.pause()
 if(player.src.startsWith('blob:'))URL.revokeObjectURL(player.src)
 player.removeAttribute('src')
 if(!active&&!recording)mode('Ready')
}
async function speak(text){
 stopVoice()
 const task=speaking=new AbortController()
 mode('Preparing voice')
 try{
  const response=await fetch('./narrate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text}),signal:task.signal})
  if(!response.ok)throw Error()
  const blob=await response.blob()
  if(speaking!==task)return
  player.src=URL.createObjectURL(blob)
  player.onended=()=>{if(speaking===task)stopVoice()}
  await player.play()
  if(speaking===task)mode('Speaking')
 }catch{
  if(speaking===task){stopVoice();notify('Audio unavailable. Click Read aloud to retry.')}
 }
}
$('sound').onclick=()=>{
 voiceOn=!voiceOn
 $('sound').setAttribute('aria-pressed',voiceOn)
 $('sound').replaceChildren(icon(voiceOn?'volume-2':'volume-x'),node('span',voiceOn?'Voice on':'Voice off'))
 icons()
 if(!voiceOn)stopVoice();else speak('Hi! I’m Milo. What are we making?')
}
function lesson(m,id){
 editing=id
 $('brief').value=m.prompt.slice(0,1600);$('answer').value=m.answer.slice(0,3600);$('lessonMode').value=m.mode
 if(m.prompt.length>1600||m.answer.length>3600)notify('Lesson shortened. Review it before saving.')
 $('learn').textContent=id?'Update example':'Add example'
 $('cancelLesson').hidden=false;tab('train')
 $('answer').focus();$('answer').scrollIntoView({block:'center'})
}
function clearLesson(){
 editing=null;$('teach').reset();$('learn').textContent='Add example';$('cancelLesson').hidden=true
}
$('cancelLesson').onclick=clearLesson
function lessons(){
 const list=$('samples');list.replaceChildren()
 for(const s of db.samples.slice().reverse()){
  const a=node('article'),buttons=node('div',null,'actions')
  buttons.append(action('Edit',()=>lesson(s,s.id)),action('Forget',()=>{
   db.samples=db.samples.filter(x=>x.id!==s.id)
   if(editing===s.id)clearLesson()
   save();lessons();notify('Example removed from training')
  }))
  a.append(node('strong',labels[s.mode]),node('p',s.prompt),node('div',s.answer,'copy'),buttons)
  list.append(a)
 }
}
$('voice').value=db.voice
$('saveVoice').onclick=()=>{db.voice=$('voice').value.trim();if(save())notify(db.voice?'Profile saved for future replies':'Profile cleared');stage?.wave()}
$('teach').onsubmit=e=>{
 e.preventDefault()
 const prompt=$('brief').value.trim(),answer=$('answer').value.trim(),format=$('lessonMode').value
 if(!prompt||!answer)return notify('Include a request and an ideal response.')
 if(!editing&&db.samples.length>=32)return notify('You have 32 examples. Edit or forget an older one.')
 const sample={id:editing||crypto.randomUUID(),mode:format,prompt,answer}
 db.samples=[...db.samples.filter(x=>x.id!==editing),sample]
 clearLesson();lessons()
 if(save())notify('Lesson learned. Try a similar request in Chat.')
 stage?.wave();$('samples').scrollIntoView({block:'nearest'})
}
async function copy(text){
 try{await navigator.clipboard.writeText(text);notify('Copied')}
 catch{notify('Select the text and use your keyboard to copy it.')}
}
function library(){
 const list=$('library');list.replaceChildren()
 if(!db.drafts.length)list.append(node('article','Choose Save draft under a chat response to keep it here.'))
 for(const d of db.drafts.slice().reverse()){
  const a=node('article'),area=node('textarea'),buttons=node('div',null,'actions')
  area.value=d.answer;area.maxLength=12000;area.setAttribute('aria-label','Edit draft')
  area.oninput=()=>{d.answer=area.value;save()}
  buttons.append(action('Copy',()=>copy(area.value)),action('Teach this edit',()=>lesson(d)),action('Delete',()=>{
   if(!confirm('Delete this saved draft?'))return
   db.drafts=db.drafts.filter(x=>x.id!==d.id);save();library()
  }))
  a.append(node('strong',labels[d.mode]+' · '+new Date(d.created).toLocaleDateString()),node('p',d.prompt.slice(0,120)),area,buttons)
  list.append(a)
 }
}
function bubble(m){
 const a=node('article',null,m.role)
 if(m.role==='assistant'){
  const name=node('strong')
  const gridVer=m.sentinel?.version||(m.social?'0.1.2':null)
  name.append(icon('sparkles'),'Milo',node('small',labels[m.mode]+(m.used?' · '+m.used+' example'+(m.used===1?'':'s'):'')+(gridVer?' · Grid v'+gridVer:'')+(m.learned?' · Learned format':'')))
  a.append(name)
 }
 a.append(node('div',m.content,'copy'))
 if(m.role==='assistant'){
  const buttons=node('div',null,'actions')
  const draft={prompt:m.prompt,answer:m.content,mode:m.mode}
  buttons.append(action('Copy',()=>copy(m.content)),action('Save draft',()=>{
   if(db.drafts.some(d=>d.id===m.id))return notify('Already saved in Drafts')
   db.drafts.push({...draft,id:m.id,created:Date.now()})
   if(save())notify('Saved to Drafts')
  }),action('Edit & teach',()=>lesson(draft)),action('Read aloud',()=>speaking?stopVoice():speak(m.content)))
  a.append(buttons)
 }
 $('messages').append(a)
 return a
}
function render(){
 $('intro').hidden=!!db.messages.length;$('new').hidden=!db.messages.length
 $('messages').replaceChildren()
 db.messages.forEach(bubble);icons();bottom()
}
const input=$('query')
input.value=db.pending||db.input||''
input.oninput=()=>{
 db.input=input.value;if(!active)delete db.pending;save();input.style.height='auto'
 input.style.height=Math.min(128,input.scrollHeight)+'px'
 if(!active&&!recording&&!speaking&&!transcribing)mode(input.value?'Typing':'Ready')
}
input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();if(!active)$('compose').requestSubmit()}}
$('new').onclick=()=>{
 if(!confirm('Clear this conversation? Saved drafts and training examples will stay.'))return
 stopVoice();db.messages=[];input.value='';$('format').value='auto';input.oninput();render()
}
const starters={
 onboard:'Hey Milo! I’m new here — give me a quick interactive tour of Sentinel Grid and show me how to prompt you.',
 decide:'I have 6 hours and 4 competing tasks with deadlines and dependencies — help me pick the smartest order: ',
 post:'Write a social post about ',
 video:'Write a 20-second UGC script for ',
 reply:'Help me reply to this comment — '
}
for(const b of document.querySelectorAll('[data-kind]'))b.onclick=()=>{
 const kind=b.dataset.kind
 $('format').value=['onboard','decide'].includes(kind)?'chat':kind
 if(!input.value||Object.values(starters).includes(input.value))input.value=starters[kind]
 input.focus();input.oninput()
 if(kind==='onboard'&&!active){stage?.wave();$('compose').requestSubmit()}
}
function controls(){
 $('new').disabled=!!(active||recording||transcribing)
 $('mic').disabled=!!(active||transcribing)
 $('send').disabled=!!(recording||transcribing)
 $('send').replaceChildren(icon(active?'square':'arrow-up'))
 $('send').title=active?'Stop reply':'Send message'
 $('send').setAttribute('aria-label',$('send').title)
 icons()
}
$('compose').onsubmit=async e=>{
 e.preventDefault()
 if(active){active.abort();return}
 const query=input.value.trim()
 if(!query||recording||transcribing)return input.focus()
 stopVoice()
 const payload={query,format:$('format').value,voice:db.voice,samples:db.samples,history:db.messages.slice(-10).map(({role,content})=>({role,content}))}
 db.pending=query;active=new AbortController()
 $('intro').hidden=true;controls()
 const user={role:'user',content:query}
 bubble(user)
 input.value='';input.oninput();mode('Thinking')
 const el=node('article');el.append(node('strong','Milo'))
 const stream=node('div','Thinking…','copy');el.append(stream);$('messages').append(el);bottom()
 const answer={role:'assistant',id:crypto.randomUUID(),prompt:query,content:''}
 try{
  const res=await fetch('./respond',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:active.signal})
  if(!res.ok)throw Error('Milo is unavailable. Try again in a moment.')
  let buffer='',finished=false
  const reader=res.body.pipeThrough(new TextDecoderStream()).getReader()
  while(true){
   const {done,value}=await reader.read()
   if(done)break
   buffer+=value
   const rows=buffer.split('\n');buffer=rows.pop()
   for(const line of rows){
    if(!line)continue
    const data=JSON.parse(line)
    if(data.error)throw Error(data.error)
    if(data.context){
     Object.assign(answer,data.context)
     if(data.context.miloStageCue)stage?.applyCue?.(data.context.miloStageCue)
     if(data.context.pixal3d?.available&&data.context.pixal3d.glbUrl)stage?.loadPixal3D?.(data.context.pixal3d.glbUrl)
    }
    if(data.token){
     const t=$('thread'),follow=t.scrollHeight-t.scrollTop-t.clientHeight<90
     mode('Writing');answer.content+=data.token;stream.textContent=answer.content
     if(follow)bottom()
    }
    if(data.done){finished=true;if(data.truncated)notify('Reply reached the length limit. Ask Milo to continue.')}
   }
  }
  if(!finished||!answer.content.trim())throw Error('Incomplete reply. Please try again.')
  db.messages.push(user,answer);db.messages=db.messages.slice(-80)
  delete db.pending;save();render()
  if(voiceOn)speak(answer.content)
 }catch(err){
  if(!input.value){input.value=query;input.oninput()}
  delete db.pending;save();render();notify(active.signal.aborted?'Reply stopped':err.message)
 }finally{
  active=null;controls();mode(speaking?'Preparing voice':input.value?'Typing':'Ready')
 }
}
async function transcribe(blob){
 const ac=new AudioContext()
 try{
  const decoded=await ac.decodeAudioData(await blob.arrayBuffer())
  const offline=new OfflineAudioContext(1,Math.ceil(decoded.duration*16000),16000)
  const source=offline.createBufferSource();source.buffer=decoded;source.connect(offline.destination);source.start()
  const mono=(await offline.startRendering()).getChannelData(0)
  const pcm=Int16Array.from(mono,n=>Math.max(-1,Math.min(1,n))*32767)
  const res=await fetch('./dictate',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:pcm})
  if(!res.ok)throw Error('No transcription. Speak a little longer or check local Whisper.')
  const {text}=await res.json()
  if(!text)throw Error('No speech detected. Try again.')
  input.value=[input.value.trim(),text].filter(Boolean).join(' ').slice(0,4000)
  input.focus();input.oninput()
 }finally{await ac.close()}
}
$('mic').onclick=async()=>{
 if(recording){if(recording.state==='recording')recording.stop();return}
 stopVoice()
 let stream
 try{
  $('mic').disabled=true
  stream=await navigator.mediaDevices.getUserMedia({audio:true})
  const rec=recording=new MediaRecorder(stream),parts=[]
  rec.ondataavailable=e=>parts.push(e.data)
  const timeout=setTimeout(()=>{if(rec.state==='recording')rec.stop()},30000)
  rec.onstop=async()=>{
   clearTimeout(timeout);stream.getTracks().forEach(t=>t.stop());recording=null;transcribing=true
   $('mic').setAttribute('aria-pressed','false');$('mic').title='Dictate in English'
   controls();mode('Transcribing')
   try{await transcribe(new Blob(parts,{type:rec.mimeType}))}catch(e){notify(e.message)}
   finally{transcribing=false;controls();mode(input.value?'Typing':'Ready')}
  }
  rec.start();mode('Listening');$('mic').setAttribute('aria-pressed','true');$('mic').title='Stop recording'
  notify('Listening for up to 30 seconds. Tap the mic to stop and review.')
 }catch{stream?.getTracks().forEach(t=>t.stop());recording=null;notify('Microphone unavailable. Allow access in your browser or type a message.')}
 finally{controls()}
}
window.addEventListener('pagehide',()=>{stopVoice();active?.abort();recording?.stream.getTracks().forEach(t=>t.stop())})
$('wave').onclick=()=>stage?.wave()
$('reset').onclick=()=>stage?.reset()
render();save()
import('./stage.js').then(({createStage})=>{stage=createStage($('scene'));stage.set($('status').textContent);stage.wave()}).catch(err=>{
 console.error(err);$('scene').style.cssText='display:grid;place-items:center';$('scene').textContent='Enable WebGL 2 to see Milo. Chat is available.'
})

$('signalLink').onclick=()=>tab('live')
if(new URLSearchParams(location.search).get('tab')==='live')tab('live')
const clock=at=>new Date(at).toLocaleTimeString()
let revision,lastChange
function signals(s){
 const live=s.fresh
 $('pulse').classList.toggle('online',!!live)
 $('sync').textContent=s.status+(s.at?' · Last read '+clock(s.at):'')+(live?' · Checks every 30s':s.status==='Connecting'?'…':' · Retrying automatically')
 $('signalLink').textContent=live?'Grid v0.1.1 · '+s.total.posts+' public posts →':'Community · '+s.status+' →'
 const key=[s.at,live].join()
 if(key===revision)return
 revision=key
 const out=$('insights')
 if(!s.total){out.replaceChildren();return}
 if(lastChange&&live&&lastChange!==s.history[0].at&&!active)stage?.wave()
 lastChange=s.history[0].at
 const metrics=node('div',null,'metrics')
 for(const [k,v] of Object.entries(s.total)){
  const cell=node('div')
  cell.append(node('b',v),node('span',k))
  metrics.append(cell)
 }
 out.replaceChildren(metrics)
 if(!live)out.append(node('p','Last known sample. Milo will skip these signals in chat until the feed reconnects.'))
 const p=s.pick
 if(!p){out.append(node('p','Waiting for eligible posts.'));return}
 const card=node('article',null,'pick'),r=s.decision.ranked
 const tied=r.length>1&&r[0].score-r[1].score<0.0001
 card.append(node('div','SENTINEL GRID v0.1.1  /  R0','eyebrow'),node('h3',r[0].label),
  node('p','Based on #'+p.id+' · '+p.topic+(tied?' · Near tie with #'+r[1].id:'')),
  node('div',p.excerpt||p.format,'quote'),
  node('p',p.likes+' likes · '+p.comments+' comments · '+p.reposts+' reposts'))
 if(live){
  const draft=action('Draft with Milo →',()=>{
   if(active||recording||transcribing)return notify('Finish the current message first.')
   tab('chat')
   if(!input.value){
    $('format').value=p.format==='video'?'video':'post'
    input.value='Draft a '+p.format+' follow-up about '+p.topic+' for Medallion XLN. '+(p.requests?'Include a brief how-to.':'Invite a conversation.')
    input.oninput()
   }else notify('Your unsent message was kept.')
   input.focus()
  })
  card.append(draft)
 }
 out.append(card,node('h3','Which formats drew a response?'))
 for(const [format,{hits,n}] of Object.entries(s.formats)){
  const line=node('div',null,'signalRow'),bar=node('progress')
  bar.max=n+2;bar.value=hits+1;bar.setAttribute('aria-label',format+' smoothed estimate')
  line.append(node('strong',format),bar,node('span',hits+' of '+n+' · '+Math.round(100*bar.value/bar.max)+'%'))
  out.append(line)
 }
 out.append(node('p','Posts with any like, comment or repost. The estimate adds one hit and one miss per format. This small sample cannot establish what works.'),
  node('h3','Learning history'))
 s.history.forEach((event,i)=>{
  const old=s.history[i+1],changes=[]
  if(old)for(const k in event.total){
   const d=event.total[k]-old.total[k]
   if(d)changes.push((d>0?'+':'')+d+' '+k)
  }
  const line=node('div',null,'event')
  line.append(node('strong',!old?'Baseline':changes.join(' · ')||'Evidence updated'),
   node('p',new Date(event.at).toLocaleString()+(event.pick?' · #'+event.pick+' · '+Math.round(100*event.estimate)+'%':' · Empty')))
  out.append(line)
 })
 out.append(node('h3','Source posts'))
 for(const post of [...s.evidence].reverse()){
  const row=node('div',null,'event')
  row.append(node('strong','#'+post.id+' · '+post.date+' · '+post.format),node('p',post.excerpt),
   node('p',post.likes+' likes · '+post.comments+' comments · '+post.reposts+' reposts'))
  if(post.sampled)row.append(node('p',post.questions+' questions · '+post.requests+' possible requests in '+post.sampled+' recent comments'))
  out.append(row)
 }
 out.append(node('p','Up to two public posts each from @medallionxln and @dwaynekshrn, excluding reposts. Up to 50 recent comments per post. No private timeline.'),
  node('p','Milo updates format estimates and sends aggregate signals to chat. Grid ranks follow-ups with fixed weights. Experimental advice only.'))
}
async function refreshSignals(){
 try{
  const response=await fetch('./signals',{signal:AbortSignal.timeout(8000)})
  if(!response.ok)throw Error()
  signals(await response.json())
 }catch{signals({status:'Studio unavailable'})}
 setTimeout(refreshSignals,5000)
}
refreshSignals()
