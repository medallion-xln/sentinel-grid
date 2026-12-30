import {test} from 'node:test'
import assert from 'node:assert/strict'
import {accessCommand,planIntent} from './intent.mjs'
import {prepare} from './adapter.mjs'

test('live chat uses the trained classifier without granting dispatch authority',()=>{
 const p={query:'Could you draft a TikTok script for a pottery demo?',history:[]}
 const {intent}=planIntent(p)
 const result=prepare(p)
 assert.equal(intent.selectedAction,'draft-ugc-video')
 assert.equal(result.strategy,intent.selectedAction)
 assert.equal(result.mode,'video')
 assert.equal(result.intent.headSha256,'419b77572d5d67fb6a8ec9d75e3b2ddeb409a3227a4f458ecf675ce5f8e65db5')
 assert.equal(result.intent.authority.canDispatch,false)
 assert.equal(prepare({...p,format:'post'}).mode,'post')
 assert.equal(prepare({...p,samples:[{prompt:p.query,mode:'reply',answer:'Thank you!'}]}).mode,'reply')
})
test('accessibility changes require a whole direct command',()=>{
 for(const [q,id] of [['Turn high contrast on','contrast'],['Enable larger text','larger'],['Switch on reduced motion','lessMotion'],['Use keyboard navigation','freeTab']]){
  assert.deepEqual(planIntent({query:q}).access,{id,enabled:true})
  assert.equal(planIntent({query:q,format:'video'}).access,undefined)
 }
 assert.deepEqual(accessCommand('Could you disable high contrast please?'),{id:'contrast',enabled:false})
 assert.deepEqual(accessCommand('Restore Tab completion'),{id:'freeTab',enabled:false})
 for(const query of ['Do not enable high contrast','Write a caption about larger text','Explain how to turn off animations','“Turn on high contrast”','Turn off high contrast and launch the warehouse','I hate all this motion']){
  assert.equal(planIntent({query}).access,undefined)
 }
})
test('reject oversized requests and invalid history counts',()=>{
 for(const p of [{query:'x'.repeat(4001)},{query:'hello',historyLength:-1},{query:'hello',historyLength:1e9}])assert.throws(()=>planIntent(p))
})
