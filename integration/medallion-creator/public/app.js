import {groups,destinations,resolveView,isRuntimeView,finishIntent,viewSuggestion,reviewPrompt} from '/catalog.js'
import {localFiles} from './local-files.js'
import {createPlanet} from './planet.js'
import * as T from 'three'
import {play,projectFrom,schedule,projectScene,projectSummary} from './game.js'
const $=id=>document.getElementById(id)
const icons=()=>window.lucide?.createIcons()
const icon=name=>{const el=document.createElement('i');el.dataset.lucide=name;return el}
const labels={post:'Social post',video:'UGC video',reply:'Comment reply',chat:'Chat'}
let stage,active,speaking,recording,editing,timer,transcribing=false,voiceOn=false
const key='medallion-creator-v1'
let db={messages:[],samples:[],drafts:[],voice:'',input:''}
try{Object.assign(db,JSON.parse(localStorage.getItem(key)||'{}'))}catch{notify('Browser storage unavailable')}
const motionPreference=matchMedia('(prefers-reduced-motion: reduce)')
function applyAccess(){
 const root=document.documentElement
 for(const id of ['contrast','larger','freeTab'])root.classList.toggle(id,!!db.access?.[id])
 root.classList.toggle('lessMotion',!!db.access?.lessMotion||motionPreference.matches)
}
motionPreference.addEventListener('change',applyAccess)
const accessLabels={contrast:'High contrast',larger:'Larger chat text',lessMotion:'Reduce motion',freeTab:'Tab navigates controls'}
for(const id of ['contrast','larger','lessMotion','freeTab']){
 $(id).checked=!!db.access?.[id]
 $(id).onchange=()=>{
  db.access??={};db.access[id]=$(id).checked
  applyAccess();refreshHint();save()
  $('announcement').textContent=`${accessLabels[id]} ${$(id).checked?'enabled':'disabled'}.`
 }
}
applyAccess()
db.chats??=[]
db.chatId??=crypto.randomUUID()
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
// A receipt belongs to one submission. Late frames and old timers cannot finish a newer task.
let receipt
function clearReceipt(){
 receipt?.clear()
 receipt=null
 $('work').hidden=true
 delete $('composer').dataset.work
}
function received(label='Reading your request'){
 clearReceipt()
 const start=performance.now(),box=$('work'),composer=$('composer')
 let closed=false,timeout,watchdog
 const tick=()=>{$('elapsed').textContent=Math.floor((performance.now()-start)/1000)+'s'}
 const interval=setInterval(tick,1000)
 const task={
  clear(){closed=true;clearInterval(interval);clearTimeout(timeout);clearTimeout(watchdog);task.cleanup?.()},
  phase(text){
   if(closed||$('workLabel').textContent===text)return
   $('workLabel').textContent=text
  },
  finish(text,state='done'){
   if(closed)return
   task.phase(text);task.clear()
   composer.dataset.work=state
   $('workAck').textContent=state==='done'?'✓':state==='error'?'!':'■'
   $('elapsed').textContent=performance.now()-start<1000?'':Math.floor((performance.now()-start)/1000)+'s'
   timeout=setTimeout(clearReceipt,state==='error'?7000:3600)
  },
  wait(text){
   if(closed)return
   task.phase(text)
   watchdog=setTimeout(()=>task.finish('Couldn’t verify the new view','error'),20000)
  }
 }
 receipt=task
 $('workAck').textContent='Received'
 box.hidden=false
 composer.dataset.work='busy'
 tick();task.phase(label)
 return task
}
function sceneReceipt(task,title){
 if(!task)return
 task.wait('Rendering the scene')
 viewer.afterFrame(()=>task.finish(title))
}

function mode(name){
 $('composer').dataset.mode=name; $('status').textContent=name;stage?.set(name)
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
 if($('workspace').hidden)foldChat(false)
 if(page!=='chat')closeHistory(false)
 for(const b of document.querySelectorAll('nav button')){
  b.setAttribute('aria-pressed',b.dataset.page===page)
  $(b.dataset.page).hidden=b.dataset.page!==page
 }
 if(page==='drafts')library()
 if(page==='train')lessons()
 if(page==='chat')bottom()
}
for(const b of document.querySelectorAll('nav button'))b.onclick=()=>tab(b.dataset.page)
function bottom(){
 const t=$('thread'),last=$('messages').lastElementChild
 if(!db.messages.length&&!active){t.scrollTop=0;return}
 t.scrollTop=t.scrollHeight
 // Keep the start of Milo’s answer visible when the next-step card is tall.
 if(!active&&last&&t.clientHeight){
  const delta=last.getBoundingClientRect().top-t.getBoundingClientRect().top-12
  if(delta<0)t.scrollTop+=delta
 }
}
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
  if(m.world)buttons.prepend(action(m.world.kind==='planet'?'Open this version':'Play '+m.world.title,()=>openWorld(m.world)))
  a.append(buttons)
  const next=m===db.messages.at(-1)?null:m.next
  if(next){
   const card=node('aside',null,'nextStep')
   const label=next.engine?'Sentinel Grid · Next step':'Suggested next step'
   const use=action('Use prompt →',()=>fillSuggestion(next.prompt))
   card.append(node('small',label),node('b',next.prompt),node('p',next.why),use)
   a.append(card)
  }
 }
 $('messages').append(a)
 return a
}
function render(){
 $('intro').hidden=!!db.messages.length;refreshChats()
 $('messages').replaceChildren()
 db.messages.forEach(bubble);icons();refreshHint();bottom()
 const answer=db.messages.at(-1)
 const announcement=answer?.role==='assistant'?answer.content:''
 if($('announcement').textContent!==announcement)$('announcement').textContent=announcement
}
// Reserve space for the actual composer, including progress and multi-line drafts.
const input=$('query')
new ResizeObserver(([entry])=>{
 const height=Math.ceil(entry.contentRect.height)
 $('studio').parentElement.style.setProperty('--composer-height',height+'px')
}).observe($('composer'))
const defaultHint=input.placeholder
matchMedia('(max-width: 600px)').addEventListener('change',refreshHint)
let hint=defaultHint
function setHint(value){
 hint=value
 refreshHint()
}
function currentSuggestion(){
 const last=db.messages.at(-1)
 if(currentView){
  if(currentView.id==='campus-lab'){
   if(last?.content?.startsWith('Campus week finished'))return {prompt:'Compare policies',why:'Check the recorded evaluation against the fixed strategy.'}
   return last?.prompt==='Show the team'?{prompt:'Next period',why:'See how the team acts in the next session.'}:{prompt:'Show the team',why:'Inspect skill, energy and selected actions.'}
  }
  if(last?.viewId===currentView.id&&last.next?.prompt&&latestDecision?.row[0]!=='Running')return last.next
  return viewSuggestion(currentView,latestDecision,last)
 }
 if(projectPlayer&&db.project){
  if(Object.values(db.project.delays||{}).some(Boolean))return {prompt:'Reset delays',why:'Compare this run with the original schedule.'}
  const id=schedule(db.project).critical[0]
  if(id)return {prompt:'Delay task '+id+' by 1 day',why:'Test how a delay on the critical path affects the finish date.'}
 }
 if(!$('planet').hidden){
  const world=db.planet||demo
  if(world.simulation)return world.speed?
   {prompt:'Finish the supply run',why:'Check the cargo delivered at the next stop.'}:
   {prompt:'Resume',why:'Restart the courier and watch the food supply change.'}
  const i=world.zones.findIndex((zone,i)=>!db.found?.includes(i))
  if(i<0)return {prompt:'Create a 3D supply simulation',why:'Explore how production and trade affect these settlements.'}
  if(last?.world?.seed===world.seed&&last.next?.prompt&&!db.found?.length)return last.next
  return {prompt:'Survey the '+world.zones[i].name,why:'Collect the next crystal by chat or select its biome in the scene.'}
 }
 if(last?.next?.prompt&&!last.viewId&&!last.world)return last.next
 if(db.view||db.planet)return {prompt:'Resume my simulation',why:'Return to your last scene in this conversation.'}
 return {prompt:last?'Open Enterprise Grid':starters.onboard,why:last?'Explore how a live simulation handles customer orders.':'Learn what Milo can do and try your first prompt.'}
}
function latestPrompt(){
 return currentSuggestion()?.prompt
}
function refreshHint(){
 const next=currentSuggestion(),prompt=next?.prompt
 input.placeholder=prompt&&!db.access?.freeTab&&!active&&(db.messages.length||$('studio').classList.contains('inWorld'))?'Tab ↹  '+prompt:hint
 const card=$('currentStep'),quick=$('quickStep')
 if(currentView&&$('workspace').hidden&&prompt&&!active)input.placeholder='Ask Milo about '+currentView.group+'…'
 if(matchMedia('(max-width: 600px)').matches)input.placeholder='Message Milo…'
 card.hidden=!prompt||!!active
 quick.hidden=card.hidden||!$('studio').classList.contains('inWorld')
 if(!prompt)return
 const update=(el,value)=>{if(el.textContent!==value)el.textContent=value}
 if(db.access?.freeTab)card.querySelector('button').removeAttribute('aria-keyshortcuts')
 else card.querySelector('button').setAttribute('aria-keyshortcuts','Tab')
 const clock=currentView&&latestDecision?.row?.[1]
 const label=next.engine?'Sentinel Grid · Next step':'Milo · Suggested next step'
 update(card.querySelector('small'),clock?label+' · '+clock:label)
 update(card.querySelector('b'),prompt)
 update(card.querySelector('p'),next.why||'')
 update(quick.querySelector('span'),prompt)
 quick.title=next.why||prompt
}
$('currentStep').querySelector('button').onclick=$('quickStep').onclick=()=>{
 const prompt=latestPrompt()
 if(prompt)fillSuggestion(prompt)
}
function canFill(prompt){
 if(!prompt||active||recording||transcribing)return false
 const draft=input.value
 if(draft===prompt)return false
 return !draft.trim()||prompt.toLowerCase().startsWith(draft.toLowerCase())||
  (document.activeElement===input&&input.selectionStart===0&&input.selectionEnd===draft.length)
}
function fillSuggestion(prompt){
 if(active||recording||transcribing)return notify('Finish this turn first.')
 if(!canFill(prompt)&&input.value!==prompt)return notify('Select your draft and press Tab to replace it.')
 input.value=prompt
 $('format').value=db.chatFormat='auto'
 input.focus({preventScroll:true})
 input.setSelectionRange(prompt.length,prompt.length)
 input.dispatchEvent(new Event('input',{bubbles:true}))
}
// Read the same suggestion as the card, including when its panel is folded.
document.addEventListener('keydown',e=>{
 if(db.access?.freeTab||e.key!=='Tab'||e.defaultPrevented||e.shiftKey||e.altKey||e.ctrlKey||e.metaKey||e.isComposing||e.repeat)return
 if(!$('chatOverlay').inert||($('chat').hidden&&!$('workspace').hidden))return
 const prompt=latestPrompt()
 if(!canFill(prompt))return
 if(![input,$('send'),$('fold'),document.body].includes(e.target)&&
    !e.target.closest('.nextStep button[aria-keyshortcuts="Tab"]'))return
 e.preventDefault()
 fillSuggestion(prompt)
},true)
input.value=db.pending||db.input||''
input.oninput=()=>{
 db.input=input.value;if(!active)delete db.pending;save();input.style.height='auto'
 input.style.height=Math.min(128,input.scrollHeight)+'px'
 if(!active&&!recording&&!speaking&&!transcribing)mode(input.value?'Typing':'Ready')
}
input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();if(!active)$('compose').requestSubmit()}}
function currentChat(){
 return {id:db.chatId,messages:db.messages,input:input.value,planet:db.planet,project:db.project,view:db.view,supply:db.supply,found:db.found,format:$('format').value}
}
function hasContent(c){return !!(c.messages.length||c.input||c.planet)}
function chatTitle(c){
 return c.messages.find(m=>m.role==='user')?.content||c.planet?.title||c.input||'Untitled'
}
function refreshChats(){
 const current=currentChat()
 $('chatTitle').textContent=current.messages.length||current.planet?chatTitle(current).slice(0,80):'History'
 $('deleteChat').disabled=!hasContent(current)||!!(active||recording||transcribing)
 if($('chatOverlay').inert)return
 const search=$('searchChats').value.trim().toLowerCase()
 const list=$('chatList')
 list.replaceChildren()
 for(const chat of [current,...db.chats]){
  if(!hasContent(chat))continue
  if(search&&![chatTitle(chat),chat.input,...chat.messages.map(m=>m.content)].some(t=>t?.toLowerCase().includes(search)))continue
  const here=chat.id===current.id
  const row=action('',()=>here?closeHistory():switchChat(chat.id))
  const caption=node('span')
  const type=chat.planet?chat.planet.title:chat.messages.length?chat.messages.length+' messages':'Unsent'
  caption.append(node('b',chatTitle(chat).slice(0,100)),node('small',here?'Current · '+type:type))
  row.append(icon(chat.planet?'globe':'message-circle'),caption)
  if(here)row.setAttribute('aria-current','true')
  list.append(row)
 }
 if(!list.children.length)list.append(node('p',search?'No matching conversations.':'Your conversations will appear here.'))
 icons()
}
function toggleHistory(open){
 $('showChats').setAttribute('aria-expanded',String(open))
 $('chatOverlay').inert=!open
 for(const el of $('chat').children)if(el.id!=='chatOverlay')el.inert=open
}
function closeHistory(restore=true){
 if($('chatOverlay').inert)return
 toggleHistory(false)
 if(restore)$('showChats').focus()
}
$('showChats').onclick=()=>{
 $('searchChats').value=''
 toggleHistory(true)
 refreshChats()
 $('closeChats').focus({preventScroll:true})
}
$('searchChats').oninput=refreshChats
$('closeChats').onclick=()=>closeHistory()
$('chatOverlay').onclick=e=>{if(e.target===$('chatOverlay'))closeHistory()}
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!$('chatOverlay').inert){e.preventDefault();closeHistory()}
})
function switchChat(id,discard=false){
 const previous=currentChat()
 if(active||recording||transcribing){refreshChats();return}
 clearReceipt()
 closeHistory(false)
 const selected=db.chats.find(c=>c.id===id)
 if(!discard&&hasContent(previous))db.chats.unshift(previous)
 if(selected)db.chats=db.chats.filter(c=>c.id!==id)
 stopVoice()
 attachments.reset()
 db.chatId=selected?.id||crypto.randomUUID()
 db.messages=selected?.messages||[]
 db.found=selected?.found||[]
 db.planet=selected?.planet
 db.view=selected?.view
 db.project=selected?.project
 db.supply=selected?.supply
 delete db.pending
 $('planet').hidden=true
 $('studio').classList.remove('inWorld')
 setHint('Message Milo…')
 input.value=selected?.input||''
 $('format').value=selected?.format||'auto'
 db.chatFormat=$('format').value
 resume()
 foldChat(true)
 input.oninput();render();input.focus()
}
$('new').onclick=()=>switchChat()
$('deleteChat').onclick=()=>{
 if(confirm('Delete this chat and its world? Saved drafts and training examples will stay.'))switchChat(db.chats[0]?.id,true)
}
$('format').value=db.chatFormat||'auto'
$('format').onchange=()=>{db.chatFormat=$('format').value;save()}
input.addEventListener('input',()=>{if(!db.messages.length)refreshChats()})
function foldChat(fold){
 $('workspace').hidden=fold
 $('reopen').setAttribute('aria-expanded',String(!fold))
 refreshHint()
 if(fold){closeHistory(false);input.focus({preventScroll:true})}
 else{bottom();$('fold').focus()}
}
$('fold').onclick=()=>foldChat(true)
$('reopen').onclick=()=>foldChat(!$('workspace').hidden)
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!e.defaultPrevented&&!$('studioMenu').open){
  if(!$('workspace').hidden)foldChat(true)
  showControls(false)
 }
})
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
 refreshHint()
 $('new').disabled=$('showChats').disabled=!!(active||recording||transcribing)
 $('deleteChat').disabled=$('new').disabled||!hasContent(currentChat())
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
 if(recording||transcribing)return
 if(attachments.has()){
  if(attachments.busy())return
  const task=received('Processing files on this device')
  try{
   if(!await attachments.submit(query))task.finish('Preview not applied','stopped')
   else sceneReceipt(task,'Local preview ready')
  }catch(err){task.finish('Preview failed','error');notify(err.message)}
  return
 }
 if(!query)return input.focus()
 const task=received()
 if(currentView?.id==='campus-lab'&&['auto','chat'].includes($('format').value)&&campusTurn(query,task))return
 const finish=['auto','chat'].includes($('format').value)&&finishIntent(query)
 if(finish)return finishTurn(finish,query,task)
 if(currentView&&isRuntimeView(currentView)&&['auto','chat'].includes($('format').value)&&await gridTurn(query,task))return
 if(viewer&&!$('planet').hidden&&!preview&&!db.planet?.simulation&&['auto','chat'].includes($('format').value)){
  const survey=query.trim().match(/^survey (?:the )?(forest|desert|highlands|arctic|wetlands)(?: crystal)?[.!]?$/i)
  if(survey){
   recordTurn(query,viewer.survey(survey[1].toLowerCase()))
   task.finish('Survey updated')
   return
  }
 }
 if(projectTurn(query,task)||route(query,task))return
 if(/^(?:please )?(?:turn|convert|transform|put)\b.*\b(?:simulation|simulator|three\.js)\b/i.test(query)){
  task.finish('More details needed','stopped')
  recordTurn(query,'I couldn’t match that request to a runnable scene. Name a Studio view or provide a project start date, tasks, durations and dependencies.')
  return
 }
 stopVoice()
 // Route supported studio templates through the existing Grid planet planner.
 const build=['auto','chat'].includes($('format').value)&&/\b(create|simulate|generate|make|build|start|launch|play|run|open)\b/i.test(query)&&!/(?:\b(?:2d|explain|tutorial|caption|script|post|how|not|platformer)\b|don't)/i.test(query)
 const simulation=build&&/\b(simulation|simulate|supply route)\b/i.test(query)
 const game=build&&/\b(game|crystal hunt)\b/i.test(query)&&!/(game theory|game plan|game of|board game)/i.test(query)
 const prompt=simulation||game?'Create a 3D world. '+query:query
 const payload={query:prompt,planet:currentView||$('planet').hidden?null:db.planet||(!build&&showingDemo?demo:null),format:$('format').value,voice:db.voice,samples:db.samples,history:db.messages.slice(-10).map(({role,content})=>({role,content}))}
 task.phase(build?'Preparing your scene':'Milo is thinking')
 db.pending=query;active=new AbortController()
 $('intro').hidden=true;controls()
 const user={role:'user',content:query}
 bubble(user)
 input.value='';input.oninput();mode('Thinking')
 const el=node('article');el.append(node('strong','Milo'))
 const stream=node('div','Thinking…','copy');el.append(stream);$('messages').append(el);bottom()
 const answer={role:'assistant',id:crypto.randomUUID(),prompt:query,content:'',viewId:currentView?.id}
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
     task.phase(answer.world?'Building the update':'Writing a reply')
     mode('Writing');answer.content+=data.token;stream.textContent=answer.content
     if(follow)bottom()
    }
    if(data.ranking){task.phase('Choosing the next step');mode('Thinking');el.append(node('small','Choosing the next step…'))}
    if(data.done){answer.next=data.next;finished=true;if(data.truncated)notify('Reply reached the length limit. Ask Milo to continue.')}
   }
  }
  active.signal.throwIfAborted()
  if(!finished||!answer.content.trim())throw Error('Incomplete reply. Please try again.')
  if(answer.world?.kind==='planet'){
   answer.world.simulation=simulation||(!game&&!!db.planet?.simulation&&answer.world.seed===db.planet.seed)
   if(game&&db.planet&& !simulation)answer.content+=' Tap the five floating crystals to complete the survey.'
   if(answer.world.simulation){
    answer.content=answer.content.replace('Tap each floating crystal to survey all five biomes. ','')
    if(simulation)answer.content+=' Trees produce food and residents consume it. The courier carries up to eight units per trip. Try “Add 3 trees to the desert” or “Pause”.'
   }
  }
  db.messages.push(user,answer);db.messages=db.messages.slice(-80)
  delete db.pending;save();render()
  if(answer.world){
   if(preview)attachments.reset()
   openWorld(answer.world,task)
   if(answer.world.kind==='planet'){
    foldChat(true)
    notify(answer.content.slice(0,200))
   }
  }else{task.finish('Reply ready');tab('chat')}
  if(voiceOn)speak(answer.content)
 }catch(err){
  task.finish(active.signal.aborted?'Stopped':'Request failed',active.signal.aborted?'stopped':'error')
  if(!input.value){input.value=query;input.oninput()}
  delete db.pending;save();render();notify(active.signal.aborted?'Reply stopped':err.message)
 }finally{
  active=null;controls();bottom();mode(speaking?'Preparing voice':input.value?'Typing':'Ready')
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
$('speakEdit').onclick=()=>{
 if(active||transcribing)return
 if(!recording&&input.value.trim())return notify('Send or clear your typed message before a voice edit.')
 recordVoice(true)
}
$('mic').onclick=()=>recordVoice(false)
async function recordVoice(apply){
 const editingWorld=db.planet
 if(recording){if(recording.state==='recording')recording.stop();return}
 stopVoice()
 let stream
 try{
  $('mic').disabled=true
  stream=await navigator.mediaDevices.getUserMedia({audio:true})
  const rec=recording=new MediaRecorder(stream),parts=[]
  rec.ondataavailable=e=>parts.push(e.data)
  const timeout=setTimeout(()=>{if(rec.state==='recording')rec.stop()},30000)
  if(apply)$('speakEdit').textContent='Stop & apply'
  rec.onstop=async()=>{
   $('speakEdit').textContent='Speak edit'
   clearTimeout(timeout);stream.getTracks().forEach(t=>t.stop());recording=null;transcribing=true
   $('mic').setAttribute('aria-pressed','false');$('mic').title='Dictate in English'
   controls();mode('Transcribing')
   let success=false
   try{await transcribe(new Blob(parts,{type:rec.mimeType}));success=true}catch(e){notify(e.message)}
   finally{transcribing=false;controls();mode(input.value?'Typing':'Ready')}
   if(success&&apply&&editingWorld===db.planet&&!active){
    $('format').value='auto'
    $('compose').requestSubmit()
   }
  }
  rec.start();mode('Listening');$('mic').setAttribute('aria-pressed','true');$('mic').title='Stop recording'
  notify(apply?'Listening. Tap Stop & apply when ready.':'Listening for up to 30 seconds. Tap the mic to stop and review.')
 }catch{stream?.getTracks().forEach(t=>t.stop());recording=null;notify('Microphone unavailable. Allow access in your browser or type a message.')}
 finally{controls()}
}
window.addEventListener('pagehide',()=>{stopVoice();active?.abort();recording?.stream.getTracks().forEach(t=>t.stop())})
$('wave').onclick=()=>stage?.wave()
$('reset').onclick=()=>stage?.reset()
let viewer,showingDemo=false,preview=null,lastSpeed=1
// A precomputed Grid example keeps the editor usable before the first chat turn.
const demo={kind:'planet',title:'Solara',seed:1165194846,time:'sunset',weather:'clear',speed:1,focus:-1,target:4,engine:'sentinel-grid-neural-v0.1.4',
 zones:[['forest','Mossreach',16,5,3,1],['desert','Sunvault',5,4,3,3],['highlands','Stormwatch',6,5,2,5],['arctic','Stillwater',5,4,3,3],['wetlands','Reedhaven',12,6,3,1]]
 .map(([name,clan,trees,aliens,houses,peaks])=>({name,clan,trees,aliens,houses,peaks}))}
const attachments=localFiles({notify,apply(edits){
 preview=edits;showScene();foldChat(true)
 const {rgb,...changes}=edits
 notify('Local preview · '+[rgb?'Lighting from sampled colors':'',...Object.entries(changes).map(([k,v])=>k+' '+v)].filter(Boolean).join(' · '))
},clear(){if(preview){preview=null;showScene()}}})
let currentView=null,latestDecision=null
window.addEventListener('message',event=>{
 if(!currentView||event.origin!==location.origin||event.source!==$('adapter').firstElementChild?.contentWindow)return
 if(event.data?.id===currentView.id&&event.data.type==='studio:viewer-error'){
  latestDecision={row:['Error','','Viewer disconnected. Reopen the view to check its status.']}
  refreshHint()
 }
 if(event.data?.type==='studio:decision'&&event.data.id===currentView.id&&Array.isArray(event.data.row)){
  latestDecision=event.data
  refreshHint()
 }
})
function bottleneck(decision){
 const f=decision.viewer.facts||{}
 const [status,clock,action,detail]=decision.row
 const title=[currentView.group,clock,status].join(' · ')
 let insight
 if(f['Hard violations']>0)insight=f['Hard violations']+' hard violations need review before advancing.'
 else if(f['Missed deadlines']!=null){
  const missed=f['Missed deadlines']
  insight=missed?missed+' missed deadlines are the clearest service issue. Check open commitments against available stock.':
   'No missed deadlines in this snapshot. The reported figures don’t establish a bottleneck. Check stock coverage and pending orders before changing the plan.'
 }else if(f.Deferred!=null){
  insight=f['Lost promises']>0?f['Lost promises']+' lost promises take priority. Inspect reassigned jobs and route conflicts.':
   f.Deferred?f.Deferred+' jobs are deferred. Check robot and station availability before assigning more work.':'No deferred jobs or lost promises reported.'
 }else if(f['Overdue jobs']!=null){
  insight=f['Overdue jobs']+' overdue jobs, '+f['Eligible repairs']+' eligible repairs and '+f['Daily credits left']+' daily credits left. Check eligibility and repair costs before dispatch.'
 }else if(f['Open dependencies']!=null)insight=f['Open dependencies']+' unresolved dependencies. Review the supporting evidence.'
 else insight='This snapshot doesn’t establish a single bottleneck.'
 return [title,insight,action,detail].filter(Boolean).join('\n')
}
function reportView(){
 if(!latestDecision)return currentView.group+' · '+currentView.name+' — '+currentView.type+'. No live decision has been reported by this view yet.'
 const {row:[status,clock,action,detail],viewer}=latestDecision
 const facts=Object.entries(viewer?.facts||{}).slice(0,8).map(([label,value])=>label+' · '+value)
 return [[currentView.group,clock,status].filter(Boolean).join(' · '),action,detail,...facts].filter(Boolean).join('\n')
}
const destination=id=>destinations.find(v=>v.id===id)
let projectPlayer=null
function openProject(plan){
 schedule(plan)
 removeViewer()
 $('planet').hidden=true
 $('studio').classList.add('inWorld','external')
 const model=structuredClone(plan)
 try{
  projectPlayer=projectScene(T,$('adapter'),model,value=>{db.project=value;save();render()})
 }catch(error){welcome();throw error}
 db.project=model;db.view='project'
 setHint('Ask about the timeline…')
 showControls(false);foldChat(true);save()
}
function projectTurn(query,task){
 const explicit=/\b(?:simulate|visuali[sz]e|animate|render|simulation|simulator|gantt|three\.js)\b/i.test(query)
 const contextual=/\b(?:turn|convert|transform|make|build|create|show|run|simulate|visuali[sz]e|animate|render|play|put|use|open)\b/i.test(query)
 const planning=/\b(?:timeline|schedule|critical path|project|tasks?)\b/i.test(query)
 const delay=query.match(/\b(?:delay(?:ed)?\s+(?:task\s+)?([a-z])|(?:task\s+)?([a-z])\s+(?:is\s+)?delayed)\s+(?:by\s+)?(\d+)\s*days?\b/i)
 const control=query.trim().toLowerCase().replace(/[.!?]+$/,'')
 let plan,reply
 try{
  if(!projectPlayer&&db.view==='project'&&db.project&&(delay||control==='reset delays'))openProject(db.project)
  if(projectPlayer&&(delay||/^(?:pause|resume|play|restart|replay|reset delays|reset|status|summary|what.s happening)(?: the simulation)?$/.test(control))){
   const action=delay?'delay':control.split(' ')[0]
   reply=['status','summary'].includes(action)||action.startsWith('what')?projectSummary(db.project):
    projectPlayer.command(action==='restart'?'replay':action,delay&&(delay[1]||delay[2]).toUpperCase(),delay?+delay[3]:1)
   plan=db.project
  }else{
   if(/\b(?:don't|do not|explain how|how to|write a post|caption|script for)\b/i.test(query))return false
   const taskInput=/^\s*[-*]?\s*task [a-z]\s*:/im.test(query)
   const followup=explicit&&contextual&&(/\b(?:this|it|that|what you learned|above|previous|our plan|these|the plan)\b/i.test(query)||planning||/^(?:simulate|visualize|run the simulation)$/i.test(query))
   if(!taskInput&&!followup)return false
   if(taskInput)plan=projectFrom(query)
   else{
    for(const m of [...db.messages].reverse()){
     if(m.role==='assistant'&&m.world){
      if(m.world.kind==='project')plan=m.world
      break
     }
     if(m.role!=='user')continue
     plan=projectFrom(m.content)
     if(plan||resolveView(m.content))break
    }
   }
   if(!plan){
    if(!taskInput&&!planning)return false
    reply='I need a project start date and one line per task. For example, “Beginning December 30, 2026” followed by “Task A: Design — 3 days, due January 1. No dependencies.”'
   }else{
    openProject(plan)
    reply=projectSummary(plan)
   }
  }
 }catch(error){
  reply='I couldn’t render the schedule. '+error.message
  plan=null
 }
 recordTurn(query,reply,plan)
 if(!plan)task.finish(reply.startsWith('I need')?'More details needed':'Timeline failed','error')
 else if(reply==='Unknown task.')task.finish('Unknown task','error')
 else if(/^(status|summary|what)/.test(control)&&!delay)task.finish('Schedule checked')
 else{
  task.wait('Updating the timeline')
  projectPlayer.afterFrame(()=>task.finish('Timeline updated'))
 }
 return true
}
function recordTurn(query,reply,plan){
 const answer={role:'assistant',mode:'chat',prompt:query,id:crypto.randomUUID(),content:reply,viewId:currentView?.id}
 if(plan)answer.world=structuredClone(plan)
 db.messages.push({role:'user',content:query},answer)
 db.messages=db.messages.slice(-80)
 stopVoice();input.value='';input.oninput();render()
 if(plan)foldChat(true)
 else tab('chat')
}
function removeViewer(){
 projectPlayer?.dispose()
 projectPlayer=null
 latestDecision=null
 $('adapter').replaceChildren()
 currentView=null
 $('studio').classList.remove('external')
}
document.querySelector('.brand').onclick=e=>{
 if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return
 e.preventDefault();$('goHome').click()
}
function welcome(){
 removeViewer()
 $('planet').hidden=true
 $('studio').classList.remove('inWorld')
 $('resume').hidden=!db.planet&&!db.view
 setHint('Message Milo…')
 showControls(false)
 stage?.wave()
}
function launch(view,task){
 if(!view||view.id==='medallion'){welcome();return}
 removeViewer()
 currentView=view
 db.view=view.id
 $('format').value='auto';db.chatFormat='auto'
 $('planet').hidden=true
 $('studio').classList.add('inWorld','external')
 const frame=document.createElement('iframe')
 frame.title=view.group+' · '+view.name
 if(task){
  task.wait('Opening '+view.group)
  const ready=event=>{
   if(event.source!==frame.contentWindow||event.origin!==location.origin||event.data?.id!==view.id)return
   if(event.data.type==='studio:viewer-error')task.finish(view.group+' unavailable','error')
   else if(event.data.type==='studio:decision'){
    task.onSnapshot?.(event.data)
    task.finish(view.group+' ready')
   }
  }
  window.addEventListener('message',ready)
  task.cleanup=()=>window.removeEventListener('message',ready)
  frame.addEventListener('load',()=>{
   if(!frame.isConnected||!frame.contentDocument?.body?.children.length)task.finish('View unavailable','error')
   else if(!frame.contentWindow.studioLayer)task.finish(view.group+' opened')
  },{once:true})
 }
 frame.src=view.url
 frame.allowFullscreen=true
 $('adapter').append(frame)
 $('viewName').textContent=view.group+' · '+view.name
 setHint(isRuntimeView(view)&&view.id!=='aoe'?'Ask for status or say “Finish this simulation”…':'Ask about this view or switch simulations…')
 showControls(false)
}
function resume(task){
 if(db.view==='project'&&db.project)openProject(db.project)
 else if(destination(db.view))launch(destination(db.view),task)
 else if(db.planet)showScene()
 else welcome()
}
function route(query,task=received()){
 const q=query.toLowerCase().trim().replace(/[.!?]+$/,'')
 const back=/^(?:go |take me |bring me )?back to milo$|^(?:home|return to milo|show milo|close simulation)$/.test(q)
 const restore=/^(?:resume|reopen|continue)(?: my| the| last| previous)* (?:world|simulation|scene|game)$/.test(q)
 const solara=/^(?:open|show|launch|play|start|resume) (?:the )?(?:solara|crystal hunt)(?: game)?$|^solara$/.test(q)
 const playback=currentView&&/^(?:pause|resume|play)(?: the)?(?: simulation)?$/.test(q)
 const prior=db.messages.at(-1)
 const compare=currentView&&q==='compare the top two options'&&prior?.viewId===currentView.id&&prior.options?.length>=2
 const diagnose=/\bbottlenecks?\b/.test(q)&&!/\b(?:write|post|caption|script|ignore|do not|don't)\b/.test(q)
 const review=currentView&&reviewPrompt(currentView)?.toLowerCase()===q
 const view=resolveView(q)
 const report=compare||review||diagnose&&!view&&currentView||currentView&&/^(?:status|summary|what.s happening|what is happening|what am i looking at|what.*(?:decision|doing|happening|going on)|why did .*|show (?:me )?(?:the )?(?:latest|current) decision|explain (?:this|the decision))\??$/.test(q)
 if(!['auto','chat'].includes($('format').value)&&!back&&!restore&&!solara&&!/^(?:open|switch to|launch) /.test(q))return false
 let reply
 if(compare){
  const [first,second]=prior.options
  reply=[currentView.group+' · '+prior.clock,
   ...prior.options.map((option,i)=>(i+1)+'. '+option.label+' · '+option.score.toFixed(3)),
   first.label+' ranked first by '+(first.score-second.score).toFixed(3)+' model score points.',
   prior.note,prior.effect].filter(Boolean).join('\n')
 }else if(report){
  reply=diagnose&&latestDecision?.viewer?bottleneck(latestDecision):reportView()
 }else if(back||view?.id==='medallion'){
  welcome();reply='Ready for your next instruction.'
 }else if(restore&&(db.planet||db.view)){
  resume(task);reply='Reopened '+(currentView?.group||(projectPlayer?'the timeline':'Solara'))+'.'
 }else if(solara){
  db.view=null;showScene();reply='Opened Solara. Select a crystal to survey a biome.'
 }else if(playback){
  const doc=$('adapter').firstElementChild.contentDocument
  const button=doc?.getElementById('play'),state=doc?.body?.dataset.play
  const play=q!=='pause'&&!q.startsWith('pause ')
  if(!button||!['true','false'].includes(state))reply='Use the playback controls in this view.'
  else if(String(play)===state)reply=play?'Already running.':'Already paused.'
  else{button.click();reply=play?'Requested playback.':'Requested a pause.'}
 }else if(view===null){
  reply='That version is unavailable. Open the library for available versions.'
 }else if(view){
  launch(view,task)
  reply='Opening '+view.group+' · '+view.name+'.'
  if(diagnose&&isRuntimeView(view)){
   reply+=' I need the first live snapshot to check for bottlenecks.'
   task.onSnapshot=decision=>{
    const m=db.messages.at(-1)
    if(currentView!==view||m?.prompt!==query||!decision.viewer)return
    m.content=bottleneck(decision)
    save();render();tab('chat')
   }
  }
 }else return false
 db.messages.push({role:'user',content:query},{role:'assistant',mode:'chat',prompt:query,id:crypto.randomUUID(),content:reply,viewId:currentView?.id,reviewed:!!(report&&latestDecision)})
 if(report&&!compare&&latestDecision){
  const {viewer,row,key}=latestDecision
  const options=viewer?.neural?.ranked?.slice(0,2)
  if(options?.length===2&&options.every(o=>o.label&&Number.isFinite(o.score))){
   Object.assign(db.messages.at(-1),{session:key,clock:row[1],options:options.map(({label,score})=>({label,score})),note:viewer.neural.note,effect:viewer.neural.effect})
  }
 }
 db.messages=db.messages.slice(-80)
 stopVoice()
 input.value='';input.oninput();render()
 if(report)task.finish('Status ready')
 else if(playback)task.finish(reply)
 else if(view===null)task.finish('Version unavailable','error')
 else if(solara||(restore&&!currentView&&!projectPlayer))sceneReceipt(task,'Scene ready')
 else if(back||view?.id==='medallion'||restore&&projectPlayer)task.finish('Ready')
 if(report)tab('chat')
 else{foldChat(true);notify(reply)}
 return true
}
$('resume').onclick=()=>{clearReceipt();resume();foldChat(true)}
$('goHome').onclick=()=>{if(!active)clearReceipt();attachments.reset();welcome();foldChat(true)}
// Reuse the catalog destinations directly so selecting a view never sends a chat turn.
const menu=$('studioMenu')
const menuSearch=$('menuSearch')
const sections=['Simulations','Apps','Games']
let chosen='Simulations'
function sectionFor(view){
 if(['zeknova','legacy'].includes(view.id))return 'Games'
 if(['Report','Diagnostics','Copilot','Production','Offline replay','Interactive review'].includes(view.type))return 'Apps'
 return 'Simulations'
}
function showDestination(view){
 if(active||recording||transcribing||attachments.busy())return notify('Finish the current request before switching views.')
 if(attachments.has())return notify('Apply or remove the selected files before switching.')
 clearReceipt()
 if(view.id==='medallion'){
  welcome();tab('chat');input.focus()
 }else if(view.id==='solara'||view.id==='supply'){
  // Both modes use the same editable Solara scene.
  const world=structuredClone(db.planet||demo)
  world.simulation=view.id==='supply'
  openWorld(world,received())
  foldChat(true)
 }else{
  launch(view,received())
  foldChat(true)
 }
 save()
}
function drawMenu(){
 const query=menuSearch.value.trim().toLowerCase()
 const list=$('menuResults')
 list.replaceChildren()
 for(const b of $('menuCategories').children)b.setAttribute('aria-pressed',String(!query&&b.textContent===chosen))
 const defaults=new Set(groups.map(g=>g.id))
 const entries=destinations.map(view=>{
  const g=groups.find(item=>item.name===view.group)
  return {view,title:view.id==='medallion'?'Sentinel Chat':g.name,detail:view.id==='medallion'?'Chat with Milo':view.name,category:sectionFor(view),symbol:g.icon}
 })
 entries.push(
  {view:{id:'supply'},title:'Supply run',detail:'Food production and deliveries',category:'Simulations',symbol:'network'},
  {view:{id:'solara'},title:'Crystal hunt',detail:'Explore Solara’s five biomes',category:'Games',symbol:'gamepad-2'},
  {href:'/#live',title:'Live dashboard',detail:'Across all grids',category:'Apps',symbol:'activity'},
  {href:'/#performance',title:'Performance',detail:'Compare results over time',category:'Apps',symbol:'chart-no-axes-combined'}
 )
 // Keep primary destinations ahead of alternate editions and replays.
 entries.sort((a,b)=>Number(!!a.view?.url&&!defaults.has(a.view.id))-Number(!!b.view?.url&&!defaults.has(b.view.id)))
 for(const category of sections){
  if(!query&&chosen!==category)continue
  const matching=entries.filter(item=>item.category===category&&(!query||
   [item.title,item.detail,item.view?.id,item.view?.group,category].join(' ').toLowerCase().includes(query)))
  if(!matching.length)continue
  if(query)list.append(node('h3',category))
  for(const {view,title,detail,symbol,href} of matching){
   const item=node(href?'a':'button',null,'menuItem')
   if(href){item.href=href;item.target='_top'}
   else item.onclick=()=>{menu.close();showDestination(view)}
   const text=node('span')
   text.append(node('b',title),node('small',detail))
   item.append(icon(symbol),text,icon('arrow-up-right'))
   list.append(item)
  }
 }
 if(!list.children.length)list.append(node('p','No matches. Try “warehouse” or “office”.'))
 list.scrollTop=0
 icons()
}
for(const category of sections){
 $('menuCategories').append(action(category,()=>{
  chosen=category;menuSearch.value='';drawMenu()
 }))
}
function toggleMenu(){
 if(menu.open){menu.close();return}
 if(currentView)chosen=sectionFor(currentView)
 menuSearch.value=''
 drawMenu()
 menu.showModal()
 menuSearch.focus()
}
$('openMenu').onclick=toggleMenu
$('closeMenu').onclick=()=>menu.close()
menu.onclick=e=>{if(e.target===menu)menu.close()}
menuSearch.oninput=drawMenu
menuSearch.onkeydown=e=>{
 if(e.key==='Enter'&&menuSearch.value.trim())$('menuResults').querySelector('.menuItem')?.click()
}
window.addEventListener('keydown',e=>{
 if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){
  e.preventDefault();toggleMenu()
 }
})
function showScene(){
 removeViewer()
 db.view=null
 const base=db.planet||demo
 showingDemo=!db.planet
 const world=structuredClone(base)
 if(preview){
  world.localPreview=true
  for(const key of ['time','weather','rgb'])if(preview[key]!=null)world[key]=preview[key]
  for(const zone of world.zones)for(const key of ['trees','houses','peaks','aliens']){
   if(preview[key]!=null)zone[key]=preview[key]
  }
 }
 const host=$('planet')
 host.hidden=false
 $('studio').classList.add('inWorld')
 setHint('Ask Milo to change the scene…')
 viewer??=createPlanet(host,found=>{
  if(showingDemo){db.planet=structuredClone(demo);showingDemo=false}
  db.found=found;save();refreshHint()
 },value=>{if(!preview)db.supply=value})
 viewer.update(world,db.found,db.supply)
 refreshHint()
 $('speed').textContent=(base.speed||lastSpeed)+'×'
 const label=base.speed?'Pause':'Resume'
 $('pause').title=label
 $('pause').setAttribute('aria-label',label)
 $('pause').replaceChildren(icon(base.speed?'pause':'play'));icons()
}
function speed(value){
 const world=db.planet||demo
 if(world.speed)lastSpeed=world.speed
 if(showingDemo)db.planet=structuredClone(demo)
 db.planet.speed=value
 showScene();save()
}
$('pause').onclick=()=>speed((db.planet||demo).speed?0:lastSpeed)
$('speed').onclick=()=>{
 const cur=(db.planet||demo).speed||lastSpeed
 speed(cur===1?2:cur===2?.5:1)
}
$('fullscreen').onclick=async()=>{
 try{
  if(document.fullscreenElement)await document.exitFullscreen()
  else await document.documentElement.requestFullscreen()
 }catch{notify('Full screen is unavailable in this browser.')}
}
document.addEventListener('fullscreenchange',()=>{
 const expanded=!!document.fullscreenElement
 $('fullscreen').title=expanded?'Exit full screen':'Full screen'
 $('fullscreen').setAttribute('aria-label',$('fullscreen').title)
 $('fullscreen').replaceChildren(icon(expanded?'minimize':'maximize'));icons()
})
function showControls(open){
 $('studio').classList.toggle('options',open)
 $('settings').setAttribute('aria-expanded',String(open))
}
$('settings').onclick=()=>showControls(!$('studio').classList.contains('options'))
document.addEventListener('click',e=>{if(!e.target.closest('#settings'))showControls(false)})
function openWorld(world,task){
 if(world.kind==='project')return openProject(world)
 if(world.kind!=='planet'){play(world);task?.finish('Game opened');return}
 try{
  if(db.planet?.seed!==world.seed)db.found=[]
  if(!world.simulation||world.seed!==db.planet?.seed)delete db.supply
  db.planet=world
  showScene()
  sceneReceipt(task,world.simulation?'Simulation updated':'Scene updated')
  save()
 }catch(e){
  task?.finish('Scene failed to load','error')
  console.error(e);$('planet').hidden=true
  notify('Unable to open Solara. Check WebGL 2 support.')
 }
}
$('leave').onclick=$('goHome').onclick
render();save()
welcome()
const launchURL=new URL(location.href)
if(launchURL.searchParams.get('planet')==='3d'){
 launchURL.searchParams.delete('planet')
 history.replaceState(history.state,'',launchURL)
 if(db.planet)showScene()
 else if(!input.value){
 input.value='Create a 3D game landscape with five biomes, aliens and two suns'
 $('compose').requestSubmit()
 }
}
import('./stage.js').then(({createStage})=>{stage=createStage($('scene'));stage.set($('status').textContent);stage.wave()}).catch(err=>{
 console.error(err);$('scene').style.cssText='display:grid;place-items:center';$('scene').textContent='Enable WebGL 2 to see Milo. Chat is available.'
})

$('signalLink').onclick=()=>tab('live')
if(new URLSearchParams(location.search).get('tab')==='live')tab('live')
const clock=at=>new Date(at).toLocaleTimeString()
let revision,lastChange,changing=false,connected=false
$('account').onclick=async()=>{
 changing=true
 $('account').disabled=true
 try{
  const r=await fetch(connected?'./disconnect':'./connect',{method:'POST'})
  if(!r.ok)return notify('Local Medallion sign-in needs the app running at 127.0.0.1:8080.')
  signals(await (await fetch('./signals')).json())
 }catch{notify('Connection failed. Check Chrome and Studio.')}
 finally{changing=false;$('account').disabled=false}
}
function signals(s){
 const live=s.fresh
 connected=!!s.timeline
 $('account').disabled=changing
 $('account').textContent=connected?'Disconnect':'Local sign-in'
 $('sourceName').textContent='MEDALLIONXLN.APACHE · '+(connected?'SIGNED-IN TIMELINE':'LOCAL DEVELOPMENT')
 $('scope').textContent=connected?'Read only · Keep the sign-in window open':'Read only · Public posts on this Mac'
 $('pulse').classList.toggle('online',!!live)
 $('sync').textContent=s.status+(s.at?' · Last read '+clock(s.at):'')+(live?(connected?' · Checks every 30s':' · Checks every 5s'):s.timeline?'':s.status==='Connecting'?'…':' · Retrying automatically')
 $('signalLink').textContent=live?'Grid v0.1.1 · '+s.total.posts+(connected?' timeline posts →':' local posts →'):'Community · '+s.status+' →'
 const key=[s.history?.[0]?.at,live,connected].join()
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
 const readable=s.evidence.reduce((n,p)=>n+p.sampled,0)
 const media=s.evidence.filter(p=>!p.format.includes('text')).length
 out.append(node('p',media+' media posts · '+readable+' readable comments out of '+s.total.comments+' reported.'))
 if(readable<s.total.comments)out.append(node('p','Counters contribute to engagement. Only available comment text informs question and request counts.'))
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
 out.append(node('p','Posts with any like, comment or repost. The estimate adds one hit and one miss per format. These counts do not measure reach or prove causation.'),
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
 out.append(node('h3',s.evidence.length>30?'Latest 30 posts':'Source posts'))
 for(const post of s.evidence.slice(-30).reverse()){
  const row=node('div',null,'event')
  row.append(node('strong','#'+post.id+' · '+post.date+' · '+post.format),node('p',post.excerpt),
   node('p',post.likes+' likes · '+post.comments+' comments · '+post.reposts+' reposts'))
  if(post.sampled)row.append(node('p',post.questions+' questions · '+post.requests+' possible requests in '+post.sampled+' recent comments'))
  out.append(row)
 }
 out.append(node('p',s.timeline?'Following feed and up to 50 suggestions. Reposts count once. Milo reads captions, media types and comment patterns. Raw media stays on Medallion.':'Local community.sqlite · Active, public originals only. Media types and caption topics are analyzed locally. No production connection.'),
  node('p','Milo updates format estimates and sends aggregate signals to chat. Grid ranks up to 24 follow-ups with fixed weights. Experimental advice only.'))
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

$('generate').onclick=()=>{
 if(active||recording||transcribing)return
 tab('chat')
 foldChat(false)
 $('format').value='auto'
 if(input.value.trim()){input.focus();return notify('Describe your game and press Send.')}
 input.value='Generate a playable 3D alien game landscape with two suns and five biomes'
 input.oninput()
 $('compose').requestSubmit()
}

// Completion stays attached to the requesting conversation, even when the
// viewer changes or the page reloads. The server owns the simulation clock.
async function runControl(id,command){
 const response=await fetch('/runtime/control?id='+encodeURIComponent(id),{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)
 })
 const data=await response.json()
 if(!response.ok||!data.row)throw Error(data.error||'Session unavailable')
 if(data.row[0]==='Error')throw Error(data.row[2])
 return data
}
async function finishTurn(request,query,task){
 if(request.local){
  const simulation=request.local==='supply'
  if($('planet').hidden||!!db.planet?.simulation!==simulation){
   const world=structuredClone(db.planet||demo)
   world.simulation=simulation
   db.planet=world;showScene()
  }
 }
 const view='view' in request?request.view:currentView
 const answer=(text,state='done')=>{
  recordTurn(query,text)
  task.finish(text.split('\n')[0],state)
 }
 const unit=request.unit
 const required={year:'enterprise',month:'civic',shift:'warehouse',week:'office',case:'decision-office',hour:'zeknova',round:'legacy'}
 if(required[unit]&&!(view?.id.startsWith(required[unit])||unit==='week'&&view?.id==='week'||unit==='case'&&view?.id==='office')||unit==='day'){
  return answer('Choose the matching simulation first, or say “Finish this simulation” to use its standard stopping point.','stopped')
 }
 if(!view){
  if(!('view' in request)&&projectPlayer)return answer('Timeline finished\n'+projectPlayer.command('finish'))
  if(!('view' in request)&&viewer&&!$('planet').hidden&&!preview){
   const result=viewer.finish()
   if(db.planet?.simulation)speed(0)
   return answer(result)
  }
  return answer('Name a simulation to finish, for example “Finish Enterprise Grid”.','stopped')
 }
 if(!isRuntimeView(view))return answer(view.name+' has no Studio playback control. Choose a runnable simulation from the menu.','stopped')
 if(view!==currentView)launch(view)
 const controller=active=new AbortController()
 controls();task.phase('Checking '+view.name)
 try{
  const opened=await runControl(view.id,{op:'open'})
  if(controller.signal.aborted)return task.finish('Stopped','stopped')
  if(view.id==='aoe')return answer('Evidence review\n'+opened.row.slice(1,4).join(' · ')+'\nReview the remaining evidence before changing the inputs.')
  if(!opened.playable)return answer('Civic is in manual mode. Choose autonomous playback or a replay before finishing.','stopped')
  if(opened.catchupMs)return answer('This simulation is catching up. Try again after recovery.','stopped')
  const session=await runControl(view.id,{op:'finish',key:opened.key,unit})
  if(!session.accepted)return answer((session.catchupMs?'Still catching up':'At the end of this run')+'\n'+session.row.slice(1,4).join(' · '))
  const job=session.finishJob
  if(controller.signal.aborted){
   await runControl(view.id,{op:'cancelFinish',key:session.key,job:job.id})
   return task.finish('Stop requested','stopped')
  }
  recordTurn(query,view.name+' · Finishing '+job.label+'. I’ll pause at the boundary and report the result.')
  db.messages.at(-1).run={id:view.id,key:session.key,job:job.id}
  save();foldChat(true);clearReceipt()
  pollRuns()
 }catch(error){answer('Couldn’t verify completion. '+error.message,'error')}
 finally{active=null;controls();bottom()}
}
let polling=false
async function pollRuns(){
 const pending=()=>[db,...db.chats].flatMap(chat=>chat.messages.filter(m=>m.run))
 if(polling||!pending().length)return
 polling=true
 const panel=$('runProgress')
 try{
  const {sessions}=await (await fetch('/runtime/list',{cache:'no-store'})).json()
  const rows=new Map()
  for(const m of pending()){
   const {id,key,job}=m.run,view=destination(id)
   const session=sessions.find(s=>s.id===id&&s.key===key)
   const result=session?.finishJob
   if(session?.row[0]==='Error')m.content=view.name+' stopped. '+session.row[2]
   else if(result?.id!==job)m.content=view.name+' changed. Check decision history for the previous run.'
   else if(result.status==='running'){
    const row=node('div')
    row.append(node('span','Finishing '+view.name+' · '+session.row[1]))
    const button=node('button','Pause')
    button.onclick=async()=>{
     button.disabled=true
     try{await runControl(id,{op:'cancelFinish',key,job})}catch(e){notify(e.message)}
    }
    row.append(button);rows.set(job,row)
    continue
   }else{
    m.content=view.group+' · '+result.label+' '+result.status+'\n'+result.detail.replace(/^neural · /,'Sentinel Grid · ')
    if(result.status==='paused'||result.status==='interrupted')m.next={prompt:'Finish '+view.name,why:'Continue this simulation to its stopping point.'}
    if(result.status==='finished'&&['enterprise','enterprise-v7','civic'].includes(id))m.content+='\nPaused at '+result.clock+'.'
   }
   delete m.run
   save()
   if(db.messages.includes(m)){
    render()
    if(m===db.messages.at(-1)&&currentView?.id===id&&!input.value&&!active)tab('chat')
    else notify(m.content)
   }
  }
  panel.replaceChildren(...rows.values());panel.hidden=!rows.size
 }catch{
  panel.textContent='Reconnecting to Studio to check progress…';panel.hidden=false
 }finally{
  polling=false
  if(pending().length)setTimeout(pollRuns,1200)
 }
}
pollRuns()
// Resolve playback against the session key, including views without a play button.
async function gridTurn(query,task){
 const view=currentView,id=view.id
 const q=query.toLowerCase().trim().replace(/[.!?]+$/,'')
 const play=/^(pause|resume|play)(?: the)?(?: simulation)?$/.exec(q)
 const speed=['slow down','normal speed','speed up'].indexOf(q)
 const inspect=['show metrics','show recent decisions','explain the map','which model is running','what changed','show the current plan','show the simulation clock','what should i do next','explain the scores','summarize this run']
 const at=q.match(/^show (snapshot|review step) ([1-9]\d?)$/)
 if(!play&&speed<0&&!inspect.includes(q)&&!at)return false
 const controller=active=new AbortController()
 controls();task.phase('Checking '+view.group)
 try{
  let snapshot=await runControl(id,{op:'open'})
  if(latestDecision?.key&&snapshot.key!==latestDecision.key)throw Error('Session changed. Reopen the view.')
  const command={op:'change',key:snapshot.key}
  let reply
  if(play||speed>=0||at){
   if(at&&id==='snapshots'&&at[1]==='snapshot'&&+at[2]<=6){
    const data=await (await fetch('/runtime/state?id=snapshots')).json()
    Object.assign(command,{play:false,n:+at[2],faction:data.state.faction})
   }else if(at&&id==='decision-office'&&at[1]==='review step')Object.assign(command,{play:false,step:+at[2]-1})
   else if(at)reply='Choose a recorded step in Decision Office or a snapshot from 1 to 6 in Clan snapshots.'
   else if(!snapshot.playable)reply='Playback is unavailable for this review. '+snapshot.row.slice(2,4).join(' · ')
   else if(play)command.play=play[1]!=='pause'
   else command.speed=(id.startsWith('enterprise')?[8,2,.25]:id.startsWith('warehouse')?[.5,1,4]:id==='civic'?[1,5,20]:['office','week'].includes(id)?[.5,2,60]:[1,2,4])[speed]
   if(!reply){
    controller.signal.throwIfAborted()
    snapshot=await runControl(id,command)
    reply=[view.name,snapshot.row[0],snapshot.row[1],speed>=0?query:null].filter(Boolean).join(' · ')
   }
  }
  const {viewer:v,row,key}=snapshot
  const facts=Object.entries(v.facts).map(([k,x])=>k+' · '+x).join('\n')
  const clock=[view.name,row[1],row[0]].join(' · ')
  if(q==='explain the map')reply=v.layer+' · '+v.legend
  if(q==='which model is running')reply=[v.name,row[4],v.adapter,v.neural?.scope].filter(Boolean).join('\n')
  if(q==='show metrics')reply=clock+'\n'+(facts||row[3])
  if(q==='show the simulation clock')reply=clock
  if(q==='show the current plan')reply=clock+'\n'+row.slice(2,4).join('\n')
  if(q==='summarize this run')reply=clock+'\n'+row.slice(2,4).join('\n')+'\n'+facts
  if(q==='what should i do next'){
   const next=viewSuggestion(view,snapshot)
   reply=next.prompt+'\n'+next.why
  }
  if(q==='explain the scores'){
   const ranks=v.neural?.ranked||[]
   reply=ranks.length?[v.neural.note,...ranks.slice(0,3).map(x=>x.label+' · '+x.score.toFixed(3)),'Higher scores rank first. Scores are not probabilities.'].join('\n'):
    'This view does not report ranked model scores.\n'+(facts||row[3])
  }
  if(q==='show recent decisions'||q==='what changed'){
   const result=await (await fetch('/runtime/history?view='+encodeURIComponent(id))).json()
   const events=result.events.filter(e=>e.run===key).slice(0,q==='what changed'?2:5)
   reply=events.map(e=>[e.clock,e.message,e.detail].filter(Boolean).join(' · ')).join('\n')||'No decisions recorded in this session yet.'
  }
  controller.signal.throwIfAborted()
  latestDecision=snapshot
  recordTurn(query,reply)
  if(play||speed>=0||at)foldChat(true)
  task.finish(play||speed>=0||at?reply.split('\n')[0]:'Review ready')
 }catch(e){
  if(controller.signal.aborted)task.finish('Stopped','stopped')
  else{recordTurn(query,'Could not verify this request. '+e.message);task.finish('Check the session','error')}
 }finally{active=null;controls();bottom()}
 return true
}

// Campus is a client-side replay. Drive its native controls and read the
// recorded outcome separately from the user's current replay.
function campusTurn(query,task){
 const q=query.toLowerCase().trim().replace(/[.?!]+$/,'')
 const commands=['status','summary','show metrics','show the current plan','show the team','show readings','compare policies','show scores','next period','previous period','pause','play','resume','finish this simulation','finish the week','finish the replay','run to completion']
 if(!commands.includes(q))return false
 const doc=$('adapter').querySelector('iframe')?.contentDocument
 const el=id=>doc?.getElementById(id)
 if(!el('day')?.textContent){
  recordTurn(query,'The campus replay is loading. Try again when its timeline appears.')
  task.finish('Waiting for the replay','stopped')
  return true
 }
 const running=el('play').textContent==='Pause'
 if((q==='pause')===running&&['pause','resume','play'].includes(q))el('play').click()
 if(q==='next period'||q==='previous period')el(q.startsWith('next')?'next':'prev').click()
 const finish=q.startsWith('finish')||q==='run to completion'
 if(finish){
  if(running)el('play').click()
  while(!el('next').disabled&&+el('timeline').value<20){
   const prior=el('timeline').value
   el('next').click()
   if(prior===el('timeline').value)break
  }
 }
 const complete=+el('timeline').value===20
 const panel=finish?'outcome':({'show metrics':'stats','compare policies':'interval','show scores':'outcome','show readings':'log','show the team':'agents','show the current plan':'choice'})[q]||'course'
 const text=el(panel).innerText.trim()
 recordTurn(query,[complete?'Campus week finished':el('heading').textContent,el('day').textContent,text].join('\n'))
 task.finish(complete?'Week complete':'Replay updated')
 return true
}
