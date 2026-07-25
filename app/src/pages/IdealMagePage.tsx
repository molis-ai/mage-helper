import { useEffect, useMemo, useState } from 'react';
import { getWorld, saveWorld, type WorldProfile } from '../lib/ipc';
import {
  MAGE_TONE_OPTIONS,
  pickRandomTone,
  quipForTone,
  styleBlurbForTone,
} from '../lib/mageTone';
import {
  AUTHOR_EMAIL,
  MAIL_CLIENTS,
  detectMailEnvironment,
  openComposeMail,
  suggestDefaultMailClient,
  type MailClientId,
} from '../lib/contactMail';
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
  const [mailBusy, setMailBusy] = useState(false);
  const [mailNote, setMailNote] = useState<string | null>(null);
  const mailEnv = useMemo(() => detectMailEnvironment(), []);
  const defaultClient = useMemo(() => suggestDefaultMailClient(), []);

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

  const sendMail = async (client: MailClientId) => {
    setMailBusy(true);
    setMailNote(null);
    try {
      const r = await openComposeMail(client, { to: AUTHOR_EMAIL });
      setMailNote(r.message);
    } catch (e) {
      setMailNote(`打开失败：${e}`);
    } finally {
      setMailBusy(false);
    }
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
          吐槽、想加风格、发现 bug，或只是想说「这馊主意还行」：
        </p>
        <button
          type="button"
          className="ideal-mage-mail ideal-mage-mail-btn"
          data-testid="author-email-primary"
          disabled={mailBusy}
          onClick={() => void sendMail(defaultClient)}
        >
          {AUTHOR_EMAIL}
        </button>
        <p className="muted small" style={{ marginTop: 8, fontWeight: 600, lineHeight: 1.5 }}>
          {mailEnv.hint}
          {!mailEnv.isTauri && '（当前非桌面壳，系统邮件可能无效）'}
        </p>

        <div className="mail-client-grid" data-testid="mail-client-picker">
          {MAIL_CLIENTS.map((c) => (
            <button
              key={c.id}
              type="button"
              className={
                defaultClient === c.id ? 'mail-client-card active' : 'mail-client-card'
              }
              data-mail-client={c.id}
              disabled={mailBusy}
              onClick={() => void sendMail(c.id)}
            >
              <strong>{c.label}</strong>
              <span className="muted small">{c.short}</span>
              {c.needsWebLogin && (
                <span className="mail-login-tag">需浏览器已登录</span>
              )}
            </button>
          ))}
        </div>
        <p className="muted small" style={{ marginTop: 10, fontWeight: 600 }}>
          无法检测 Gmail/Outlook 是否已登录——若弹出登录页，登录后即可继续写信。上次选用的方式会记住。
        </p>
        {mailNote && (
          <div
            className={mailNote.includes('失败') || mailNote.includes('无法') ? 'error' : 'status'}
            data-testid="mail-open-status"
            role="status"
          >
            {mailNote}
          </div>
        )}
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
