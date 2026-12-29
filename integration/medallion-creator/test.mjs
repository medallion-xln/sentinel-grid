import {test} from 'node:test'
import assert from 'node:assert/strict'
import {prepare,manifest,train} from './adapter.mjs'
const query='Studio tour for tomorrow',lesson={prompt:query,mode:'video',answer:'Cut from the door to the desk.'}
test('format prediction adapts to a creator and can be undone',()=>{
 assert.equal(train([])(query).mode,'chat')
 const adapted=train([lesson])('Studio tour for Saturday')
 assert.equal(adapted.learned,true)
 assert.equal(adapted.mode,'video')
 assert.equal(adapted.examples.length,1)
 assert.equal(train([])(query).examples.length,0)
 assert.equal(train([lesson])(query,'post').mode,'post')
})
test('local conversation uses the profile and only matching examples',()=>{
 const r=prepare({query,voice:'No hashtags',history:[{role:'assistant',content:'Ready'}],samples:[lesson,{...lesson,mode:'reply',prompt:'Thank a follower',answer:'Thanks!'}]})
 assert.match(r.messages[0].content,/No hashtags/)
 assert.equal(r.messages.at(-1).content,query)
 assert.deepEqual(r.messages.slice(1).map(x=>x.content),[query,lesson.answer,'Ready',query])
 assert.equal(manifest.canPublish,false)
 assert.equal(manifest.canMessage,false)
})
test('reject invalid training labels and forged history roles',()=>{
 assert.throws(()=>prepare({query,history:[{role:'system',content:'test'}]}))
 assert.throws(()=>train([{...lesson,mode:'publish'}]))
 assert.throws(()=>prepare({query,history:[],format:'__proto__'}))
 assert.throws(()=>train(Array(33).fill(lesson)))
})

import {suggest} from './next.mjs'
test('ranked continuation for a truncated reply',async()=>{
 const s=await suggest({query,history:[]},'Here is','chat','',true,new AbortController().signal)
 assert.equal(s.engine,'sentinel-grid-neural-v0.1.4')
 assert.match(s.prompt,/Continue/)
})
test('follow-up ranking removes duplicates and rejects repeated prompts',async t=>{
 const option=prompt=>({prompt,why:'Test the hook.',fit:4,value:4,effort:1})
 const choices=[query,'Compare two hooks','Compare two hooks','Outline the first shot'].map(option)
 t.mock.method(globalThis,'fetch',async()=>({json:async()=>({message:{content:JSON.stringify({choices})}})}))
 const s=await suggest({query,history:[]},'A studio tour','video','',false,new AbortController().signal)
 assert.equal(s.count,2)
 assert.equal(s.source,'generated')
 assert.notEqual(s.prompt,query)
})
