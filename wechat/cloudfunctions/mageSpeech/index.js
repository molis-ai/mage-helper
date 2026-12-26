const cloud = require('@cloudbase/node-sdk')
const { Client } = require('tencentcloud-sdk-nodejs-asr').asr.v20190614

const fail = code => ({ ok: false, code })
const buckets = new Map()

// 限制内测账号的突发请求。各实例独立，免费包耗尽时由腾讯云的停服设置兜底。
function take(owner, now) {
  const recent = (buckets.get(owner) || []).filter(t => now - t < 60000)
  if (recent.length >= 6) return false
  buckets.set(owner, [...recent, now])
  return true
}

function mp3Length(data) {
  if (typeof data !== 'string' || data.length < 1024 || data.length > 560000 ||
      data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return 0
  const audio = Buffer.from(data, 'base64')
  if (audio.toString('base64') !== data) return 0
  // 微信录音器返回的 MP3 可能以 ID3 元数据或 MPEG 音频帧开头。
  const id3 = audio.toString('ascii', 0, 3) === 'ID3'
  const frame = audio[0] === 0xff && (audio[1] & 0xe6) === 0xe2
  return (id3 || frame) && audio.length <= 420000 ? audio.length : 0
}

function credentials(env) {
  if (env.TENCENTCLOUD_SECRETID && env.TENCENTCLOUD_SECRETKEY && env.TENCENTCLOUD_SESSIONTOKEN) {
    return { secretId: env.TENCENTCLOUD_SECRETID, secretKey: env.TENCENTCLOUD_SECRETKEY, token: env.TENCENTCLOUD_SESSIONTOKEN }
  }
  if (env.ASR_SECRET_ID && env.ASR_SECRET_KEY) {
    return { secretId: env.ASR_SECRET_ID, secretKey: env.ASR_SECRET_KEY }
  }
}

exports.main = async (event = {}) => {
  try {
    const { WX_OPENID: owner, WX_APPID: appid } = cloud.getCloudbaseContext()
    const env = process.env
    if (!owner || !appid || appid !== env.MAGE_APPID ||
        !(env.MAGE_ALLOWED_OPENIDS || '').split(',').some(id => id.trim() === owner)) return fail('DENIED')
    const credential = credentials(env)
    if (!credential || env.MAGE_ASR_ENABLED !== '1') return fail('DISABLED')
    if (event.action === 'check') return { ok: true }
    if (event.action !== 'transcribe' || event.consent !== true) return fail('DENIED')
    const length = mp3Length(event.audio)
    if (!length) return fail('AUDIO')
    if (!take(owner, Date.now())) return fail('LIMIT')
    const client = new Client({
      credential, region: 'ap-guangzhou',
      profile: { httpProfile: { reqTimeout: 12, endpoint: 'asr.tencentcloudapi.com' } }
    })
    // 只调用中国大陆一句话识别，禁止客户端指定 URL、引擎或增值参数。
    const result = await client.SentenceRecognition({
      EngSerViceType: '16k_zh', SourceType: 1, VoiceFormat: 'mp3',
      Data: event.audio, DataLen: length
    })
    const text = typeof result.Result === 'string' ? result.Result.trim() : ''
    return text ? { ok: true, text } : fail('EMPTY')
  } catch (error) {
    const code = String(error?.code || '')
    if (/^FailedOperation\.UserHasNo(Free)?Amount$/.test(code)) return fail('QUOTA')
    if (/^InvalidParameter/.test(code)) return fail('AUDIO')
    if (/^RequestLimitExceeded/.test(code)) return fail('LIMIT')
    if (/^(AuthFailure|UnauthorizedOperation|FailedOperation\.(UserNotRegistered|ServiceIsolate))/.test(code)) {
      return fail('DISABLED')
    }
    // SDK 错误可能包含请求参数。不要输出录音、转写、身份、凭据或原始异常。
    return fail('UNAVAILABLE')
  }
}
