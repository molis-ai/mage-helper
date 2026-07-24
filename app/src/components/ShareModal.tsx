import { useRef, useState } from 'react';
import {
  buildShareCard,
  exportShareH5Payload,
  updateShareText,
  type ShareSnapshot,
} from '../lib/ipc';
import {
  downloadBlob,
  exportShareCardPngBlob,
} from '../lib/shareCardExport';
import { MageAvatar } from './MageAvatar';
import { Btn, Toast } from './ui';

export function ShareModal({
  caseId,
  provider,
  model,
  onClose,
}: {
  caseId: string;
  provider?: string | null;
  model?: string | null;
  onClose: () => void;
}) {
  const [tier, setTier] = useState<'pub' | 'friends'>('pub');
  const [card, setCard] = useState<ShareSnapshot | null>(null);
  const [sit, setSit] = useState('');
  const [think, setThink] = useState('');
  const [sol, setSol] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  const flash = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(null), 1400);
  };

  const exportPng = async () => {
    const s = sit || card?.sit || '';
    const t = think || card?.think || '';
    const o = sol || card?.sol || '';
    if (!s && !t && !o) {
      setErr('请先生成分享卡再导出图片');
      return;
    }
    setExporting(true);
    setErr(null);
    try {
      const blob = await exportShareCardPngBlob({
        sit: s,
        think: t,
        sol: o,
        tierLabel: tier === 'pub' ? '可公开 · 已脱敏' : '仅好友 · 更具体',
      });
      if (!blob || blob.size === 0) throw new Error('导出图片为空');
      downloadBlob(blob, `mage-share-${Date.now()}.png`);
      flash('图片已下载 🖼');
    } catch (e) {
      setErr(`导出图片失败：${e}`);
    } finally {
      setExporting(false);
    }
  };

  const gen = async (t: 'pub' | 'friends') => {
    setTier(t);
    setLoading(true);
    setErr(null);
    try {
      const snap = await buildShareCard(caseId, t, provider, model);
      setCard(snap);
      setSit(snap.sit);
      setThink(snap.think);
      setSol(snap.sol);
      setEditing(false);
    } catch (e) {
      setErr(String(e));
    } finally {
      setLoading(false);
    }
  };

  const saveEdit = async () => {
    if (!card) return;
    const snap = await updateShareText(card.id, sit, think, sol);
    setCard(snap);
    setEditing(false);
    flash('文案已改');
  };

  const copyText = async () => {
    if (!card) return;
    const text = `【情景】${sit || card.sit}\n\n【思路】${think || card.think}\n\n【方案】${sol || card.sol}\n\n——来自「马哥的馊主意」`;
    try {
      await navigator.clipboard.writeText(text);
      flash('已复制 📋');
    } catch {
      setErr('复制失败');
    }
  };

  const copyLink = async () => {
    if (!card) return;
    try {
      const payload = await exportShareH5Payload(card.id);
      // 相对仓库 share-h5；部署后可换成真实域名
      const url = `${window.location.origin.replace(/:\d+$/, '')}/share-h5/?s=${payload}`;
      // 本地更实用：纯 payload 说明
      const link = `share-h5/index.html?s=${payload}`;
      await navigator.clipboard.writeText(link);
      flash('链接已复制');
      void url;
    } catch (e) {
      setErr(String(e));
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <Toast show={!!toast}>{toast}</Toast>
      <div className="modal share-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>晒成战报</h2>
          <Btn variant="ghost" size="sm" onClick={onClose}>
            ×
          </Btn>
        </div>
        <div className="modal-body">
          <p className="sub" style={{ marginBottom: 8 }}>
            情景 · 思路 · 方案。默认可公开强脱敏。可编辑后再复制。
          </p>
          <div className="tier-row">
            <button
              type="button"
              className={tier === 'pub' ? 'chip active' : 'chip'}
              onClick={() => gen('pub')}
            >
              可公开
            </button>
            <button
              type="button"
              className={tier === 'friends' ? 'chip active' : 'chip'}
              onClick={() => gen('friends')}
            >
              仅好友
            </button>
          </div>
          {!card && !loading && (
            <Btn variant="primary" onClick={() => gen(tier)}>
              生成分享卡
            </Btn>
          )}
          {loading && (
            <div className="mage-row">
              <MageAvatar mood="think" size={40} bounce />
              <span style={{ fontWeight: 700 }}>收成战报中…</span>
            </div>
          )}
          {err && <div className="error">{err}</div>}
          {card && (
            <div className="share-card-preview" ref={cardRef} data-testid="share-card-preview">
              <div className="share-card-head">
                <MageAvatar mood="guide" size={52} />
                <div>
                  <strong style={{ fontWeight: 800 }}>马哥的馊主意</strong>
                  <span className="muted small" style={{ display: 'block' }}>
                    {tier === 'pub' ? '可公开 · 已脱敏' : '仅好友 · 更具体'}
                  </span>
                </div>
              </div>
              {editing ? (
                <>
                  <label className="field">
                    情景
                    <textarea rows={2} value={sit} onChange={(e) => setSit(e.target.value)} />
                  </label>
                  <label className="field">
                    思路
                    <textarea rows={2} value={think} onChange={(e) => setThink(e.target.value)} />
                  </label>
                  <label className="field">
                    方案
                    <textarea rows={3} value={sol} onChange={(e) => setSol(e.target.value)} />
                  </label>
                  <Btn size="sm" variant="primary" onClick={saveEdit}>
                    保存文案
                  </Btn>
                </>
              ) : (
                <>
                  <section>
                    <h3>情景</h3>
                    <p>{sit}</p>
                  </section>
                  <section>
                    <h3>思路</h3>
                    <p>{think}</p>
                  </section>
                  <section>
                    <h3>方案</h3>
                    <p>{sol}</p>
                  </section>
                </>
              )}
              <p className="muted small" style={{ marginTop: 8 }}>
                分享默认强脱敏。仅好友档请自行确认隐私。
              </p>
              <div className="row-actions">
                <Btn variant="primary" onClick={copyText}>
                  复制文案
                </Btn>
                <Btn
                  variant="primary"
                  onClick={exportPng}
                  disabled={exporting}
                  data-testid="share-export-png"
                >
                  {exporting ? '出图中…' : '导出图片 PNG'}
                </Btn>
                <Btn onClick={copyLink}>复制 H5 链接</Btn>
                <Btn onClick={() => setEditing((e) => !e)}>{editing ? '预览' : '编辑文案'}</Btn>
                <Btn variant="ghost" onClick={onClose}>
                  关闭
                </Btn>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
