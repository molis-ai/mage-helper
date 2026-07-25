import type { Material } from '../../lib/types';
import { Btn } from '../../components/ui';
import { speakerLabelZh, type SpeakerRole } from '../../lib/speakerLabel';

/** 工作台右侧：材料列表与补贴（从 CaseWorkbench 拆出） */
export function CaseMaterialsSide({
  materials,
  isClosed,
  busy,
  extraMat,
  setExtraMat,
  speaker = '',
  setSpeaker,
  onAdd,
}: {
  materials: Material[];
  isClosed: boolean;
  busy: boolean;
  extraMat: string;
  setExtraMat: (v: string) => void;
  speaker?: SpeakerRole | '';
  setSpeaker?: (v: SpeakerRole | '') => void;
  onAdd: () => void;
}) {
  return (
    <div className="side-section" data-testid="materials-section">
      <h3>材料 · {materials?.length || 0}</h3>
      {(materials || []).length === 0 && (
        <div className="side-card muted materials-empty-tip" data-testid="materials-empty-tip">
          <strong style={{ fontWeight: 800 }}>尚无材料</strong>
          <p style={{ margin: '6px 0 0', fontWeight: 600, lineHeight: 1.45 }}>
            下方文本框补贴聊天；可标「主要是我/对方」。或在本页外<strong>粘贴大段 / 拖入 .txt / 截图</strong>
            。飞书·Slack 可在「IM 对接」授权入库。
          </p>
        </div>
      )}
      {(materials || []).map((m) => (
        <div key={m.id} className="side-card" data-testid="material-item">
          <span className="pill">{speakerLabelZh(m.parsed) !== '材料' ? speakerLabelZh(m.parsed) : m.parsed || m.kind}</span>
          {m.localOnly !== false && (
            <span className="muted small" style={{ marginLeft: 6 }}>
              本地
            </span>
          )}
          <div className="material-snip" style={{ border: 'none', paddingTop: 4 }}>
            {m.raw.slice(0, 200)}
            {m.raw.length > 200 ? '…' : ''}
          </div>
        </div>
      ))}
      {!isClosed && (
        <div className="side-card" data-testid="materials-add">
          <textarea
            rows={2}
            placeholder="补贴材料（聊天/纪要）…"
            value={extraMat}
            onChange={(e) => setExtraMat(e.target.value)}
            disabled={busy}
          />
          {setSpeaker && (
            <div className="chip-grid" style={{ margin: '6px 0' }} data-testid="mat-speaker-chips">
              <button
                type="button"
                className={speaker === 'me' ? 'chip active' : 'chip'}
                disabled={busy}
                onClick={() => setSpeaker(speaker === 'me' ? '' : 'me')}
              >
                主要是我
              </button>
              <button
                type="button"
                className={speaker === 'other' ? 'chip active' : 'chip'}
                disabled={busy}
                onClick={() => setSpeaker(speaker === 'other' ? '' : 'other')}
              >
                主要是对方
              </button>
            </div>
          )}
          <Btn size="sm" onClick={onAdd} disabled={!extraMat.trim() || busy}>
            {busy ? '…' : '加入材料'}
          </Btn>
        </div>
      )}
    </div>
  );
}
