const assert = require('node:assert/strict')
const { compileFunction } = require('node:vm')
const file = require.resolve('../cloudfunctions/mageSpeech')
const context = { WX_OPENID: 'tester', WX_APPID: 'test-app' }
let calls = 0, result
class Client {
  constructor(options) {
    assert.equal(options.credential.secretId, 'mock-id')
    assert.equal(options.profile.httpProfile.endpoint, 'asr.tencentcloudapi.com')
    assert.equal(options.region, 'ap-guangzhou')
  }
  async SentenceRecognition(params) {
    calls++
    assert.deepEqual(params, { EngSerViceType:'16k_zh', VoiceFormat:'mp3', SourceType:1, Data:audio, DataLen:1024 })
    if (result instanceof Error) throw result
    return { Result:result }
  }
}
// 在独立的 CommonJS 作用域注入测试替身，离线测试不加载腾讯云客户端。
const mocks = {
  '@cloudbase/node-sdk': { getCloudbaseContext: () => context },
  'tencentcloud-sdk-nodejs-asr': { asr: { v20190614: { Client } } }
}
const isolated = {}
compileFunction(require('node:fs').readFileSync(file, 'utf8'), ['require', 'exports'], { filename: file })(
  name => { assert(Object.hasOwn(mocks, name)); return mocks[name] }, isolated
)
const { main } = isolated
const raw = Buffer.alloc(1024, 0)
raw[0] = 0xff
raw[1] = 0xf3
const audio = raw.toString('base64')
const call = patch => main({action:'transcribe', audio, consent:true, ...patch})
async function test() {
  for (const k of ['TENCENTCLOUD_SECRETID','TENCENTCLOUD_SECRETKEY','TENCENTCLOUD_SESSIONTOKEN','ASR_SECRET_ID','ASR_SECRET_KEY','MAGE_ASR_ENABLED']) delete process.env[k]
  Object.assign(process.env,{ MAGE_APPID:'test-app', MAGE_ALLOWED_OPENIDS:'tester' })
  assert.equal((await call()).code,'DISABLED')
  Object.assign(process.env,{ASR_SECRET_ID:'mock-id',ASR_SECRET_KEY:'mock-key',MAGE_ASR_ENABLED:'1'})
  context.WX_APPID='wrong'
  assert.equal((await call({WX_APPID:'test-app'})).code,'DENIED')
  context.WX_APPID='test-app'
  context.WX_OPENID='another'
  assert.equal((await call({WX_OPENID:'tester'})).code,'DENIED')
  context.WX_OPENID='tester'
  assert.deepEqual(await main({action:'check'}),{ok:true})
  for (const consent of [false,undefined,'true']) assert.equal((await call({consent})).code,'DENIED')
  for (const data of [null,'',audio+'=',Buffer.alloc(1024).toString('base64'),'a'.repeat(560004)])
    assert.equal((await call({audio:data})).code,'AUDIO')
  assert.equal(calls,0)
  result=' 明天下午开会。 '
  assert.deepEqual(await call({Url:'unused',VoiceFormat:'wav'}),{ok:true,text:'明天下午开会。'})
  result=' '
  assert.equal((await call()).code,'EMPTY')
  for (const [code,expected] of [['FailedOperation.UserHasNoFreeAmount','QUOTA'],['FailedOperation.UserHasNoAmount','QUOTA'],['AuthFailure.UnauthorizedOperation','DISABLED'],['Unexpected','UNAVAILABLE']]) {
    result=Object.assign(Error('private'),{code})
    assert.deepEqual(await call(),{ok:false,code:expected})
  }
  assert.equal((await call()).code,'LIMIT')
  assert.equal(calls,6)
  console.log('PASS: speech identity, allowlist, consent, input validation, ASR payload, empty result, quota, limit and safe errors')
}
test().catch(e => {console.error(e);process.exitCode=1})
