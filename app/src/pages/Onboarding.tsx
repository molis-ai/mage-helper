import { useState } from 'react';
import { saveWorld } from '../lib/ipc';
import type { WorldProfile } from '../lib/types';
import { MageBubble, MageHero } from '../components/MageAvatar';
import { Btn } from '../components/ui';

const WHO_OPTS = ['研发/技术', '产品/设计', '运营/市场', '管理/老板', '其他打工人'];
const WHERE_OPTS = ['大厂业务线', '创业公司', '传统企业', '外包/乙方', '自由职业'];
const WITH_OPTS = ['直属老板', '跨部门同事', '客户', '下属', '平级搭档'];

export function Onboarding({ onDone }: { onDone: (w: WorldProfile) => void }) {
  const [step, setStep] = useState(0);
  const [who, setWho] = useState('');
  const [where, setWhere] = useState('');
  const [withList, setWithList] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const skip = async () => {
    setBusy(true);
    setErr(null);
    try {
      const w = await saveWorld({
        who: '',
        where: '',
        with: [],
        skipped: true,
        completed: false,
        updatedAt: new Date().toISOString(),
        tone: '',
      });
      onDone(w);
    } catch (e) {
      setErr(`保存失败：${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    setBusy(true);
    setErr(null);
    try {
      const w = await saveWorld({
        who,
        where,
        with: withList,
        skipped: false,
        completed: true,
        updatedAt: new Date().toISOString(),
        tone: '',
      });
      onDone(w);
    } catch (e) {
      setErr(`保存失败：${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const toggleWith = (x: string) => {
    setWithList((prev) =>
      prev.includes(x) ? prev.filter((i) => i !== x) : [...prev, x],
    );
  };

  const dots = (
    <div className="steps-dot" aria-hidden>
      <span className={step > 1 ? 'done' : step === 1 ? 'on' : ''} />
      <span className={step > 2 ? 'done' : step === 2 ? 'on' : ''} />
      <span className={step === 3 ? 'on' : ''} />
    </div>
  );

  return (
    <div className="onboarding">
      <div className="onboarding-card">
        {err && <div className="error">{err}</div>}
        {step === 0 && (
          <>
            <MageHero mood="cheer" size={112} caption="损友上线" />
            <h1>马哥的馊主意</h1>
            <p className="lede">少绕弯，少背锅，把事办明白。</p>
            <MageBubble mood="wink">
              把聊天或眼前破事丢进来。我先拆局，再给你一句能直接发出去的话。本地优先，Key
              你自己带着。
            </MageBubble>
            <div className="row-actions" style={{ justifyContent: 'center' }}>
              <Btn variant="primary" size="lg" onClick={() => setStep(1)}>
                先试一次
              </Btn>
            </div>
            <div style={{ textAlign: 'center', marginTop: 8 }}>
              <Btn variant="ghost" size="sm" disabled={busy} onClick={skip}>
                跳过战场设置，直接办事
              </Btn>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            {dots}
            <MageBubble mood="guide">
              先花一分钟建你的战场。可跳过，但补上了我更准。
            </MageBubble>
            <h1 style={{ fontSize: 22, textAlign: 'left' }}>我是谁？</h1>
            <p className="sub">选最贴近的就行，不是简历。</p>
            <div className="opt-grid">
              {WHO_OPTS.map((o) => (
                <button
                  key={o}
                  type="button"
                  className={who === o ? 'opt on' : 'opt'}
                  onClick={() => setWho(o)}
                >
                  {o}
                </button>
              ))}
            </div>
            <div className="row-actions" style={{ justifyContent: 'space-between' }}>
              <Btn variant="ghost" disabled={busy} onClick={skip}>
                跳过，先办事
              </Btn>
              <Btn variant="primary" disabled={!who} onClick={() => setStep(2)}>
                下一步
              </Btn>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            {dots}
            <MageBubble mood="smirk">战场大概长什么样？别谦虚也别吹。</MageBubble>
            <h1 style={{ fontSize: 22, textAlign: 'left' }}>我在哪？</h1>
            <p className="sub">环境不同，话术调性会跟着变。</p>
            <div className="opt-grid">
              {WHERE_OPTS.map((o) => (
                <button
                  key={o}
                  type="button"
                  className={where === o ? 'opt on' : 'opt'}
                  onClick={() => setWhere(o)}
                >
                  {o}
                </button>
              ))}
            </div>
            <div className="row-actions" style={{ justifyContent: 'space-between' }}>
              <Btn variant="ghost" disabled={busy} onClick={skip}>
                跳过
              </Btn>
              <Btn variant="primary" disabled={!where} onClick={() => setStep(3)}>
                下一步
              </Btn>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            {dots}
            <MageBubble mood="think">常跟谁磨？可多选，以后画像从这里长出来。</MageBubble>
            <h1 style={{ fontSize: 22, textAlign: 'left' }}>常跟谁？</h1>
            <p className="sub">不建通讯录，只记战场。</p>
            <div className="opt-multi">
              {WITH_OPTS.map((o) => (
                <button
                  key={o}
                  type="button"
                  className={withList.includes(o) ? 'opt on' : 'opt'}
                  onClick={() => toggleWith(o)}
                >
                  {o}
                </button>
              ))}
            </div>
            <div className="row-actions" style={{ justifyContent: 'space-between' }}>
              <Btn variant="ghost" disabled={busy} onClick={skip}>
                跳过
              </Btn>
              <Btn variant="primary" disabled={busy} onClick={finish}>
                进今天，开干
              </Btn>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
