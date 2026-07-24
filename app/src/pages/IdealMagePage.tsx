import { useEffect, useState } from 'react';
import { getWorld, saveWorld, type WorldProfile } from '../lib/ipc';
import {
  AUTHOR_EMAIL,
  AUTHOR_MAILTO,
  MAGE_TONE_OPTIONS,
  pickRandomTone,
  quipForTone,
  styleBlurbForTone,
} from '../lib/mageTone';
import { MageAvatar, MageBubble } from '../components/MageAvatar';
import { Btn } from '../components/ui';

export function IdealMagePage({
  onWorldChange,
}: {
  onWorldChange?: (w: WorldProfile) => void;
}) {
  const [world, setWorld] = useState<WorldProfile | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [quipFlash, setQuipFlash] = useState(0);

  useEffect(() => {
    getWorld()
      .then(setWorld)
      .catch(() => setWorld(null));
  }, []);

  const tone = world?.tone || '';
  const blurb = styleBlurbForTone(tone);
  const quip = quipForTone(tone);

  const setTone = async (next: string) => {
    if (!world) return;
    try {
      const w = await saveWorld({
        ...world,
        tone: next,
        updatedAt: new Date().toISOString(),
      });
      setWorld(w);
      onWorldChange?.(w);
      setStatus(next ? `已记住：你心目中的马哥 · ${next}` : '已清除固定风格（不限）');
      setQuipFlash((n) => n + 1);
    } catch (e) {
      setStatus(`保存失败：${e}`);
    }
  };

  const randomStyle = async () => {
    const next = pickRandomTone();
    await setTone(next);
  };

  return (
    <div className="page ideal-mage">
      <header className="page-header">
        <div>
          <h1>你心目中的马哥</h1>
          <p className="sub">定调性、认人设——给方案时会尽量往这边靠（不锁死结论）</p>
        </div>
      </header>

      <div className="ideal-mage-hero">
        <MageAvatar size={88} mood={tone === '毒蛇' || tone === '阴阳怪气' ? 'smirk' : 'cheer'} bounce />
        <MageBubble mood="wink" key={quipFlash}>
          {quip}
        </MageBubble>
      </div>

      <section className="panel" data-testid="ideal-mage-tones">
        <h2>话术语气 / 风格</h2>
        <p className="muted small">从设置挪到这里了。选一个你「心目中的马哥」；离线也会带上这个调性。</p>
        <div className="chip-grid">
          {MAGE_TONE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={tone === opt.value ? 'chip active' : 'chip'}
              onClick={() => setTone(opt.value)}
              data-tone={opt.value || 'none'}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className="ideal-mage-blurb panel-primary" data-testid="ideal-mage-blurb">
          <strong style={{ fontWeight: 800 }}>当前人设</strong>
          <p style={{ margin: '8px 0 0', fontWeight: 600, lineHeight: 1.55 }}>{blurb}</p>
        </div>
        <div className="row-actions" style={{ marginTop: 12 }}>
          <Btn variant="primary" onClick={randomStyle} data-testid="ideal-mage-random">
            🎲 随机一个马哥
          </Btn>
          {tone && (
            <Btn variant="ghost" onClick={() => setTone('')}>
              清空（不限）
            </Btn>
          )}
        </div>
        {status && <div className="status">{status}</div>}
      </section>

      <section className="panel" data-testid="ideal-mage-contact">
        <h2>找马哥作者聊聊</h2>
        <p className="muted" style={{ fontWeight: 600, lineHeight: 1.55 }}>
          吐槽、想加风格、发现 bug，或只是想说「这馊主意还行」——点邮箱直接写信：
        </p>
        <a className="ideal-mage-mail" href={AUTHOR_MAILTO}>
          {AUTHOR_EMAIL}
        </a>
        <p className="muted small" style={{ marginTop: 8 }}>
          点击将打开系统邮件（mailto）。
        </p>
      </section>

      <section className="panel ideal-mage-fun">
        <h2>马哥人设小抄</h2>
        <ul className="ideal-mage-quip-list">
          {MAGE_TONE_OPTIONS.filter((o) => o.value).map((o) => (
            <li key={o.id}>
              <button type="button" className="linkish" onClick={() => setTone(o.value)}>
                <b>{o.label}</b>
              </button>
              <span className="muted"> — 「{o.quip}」</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
