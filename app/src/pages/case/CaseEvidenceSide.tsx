import { useEffect, useState } from 'react';
import type { Fact, Material } from '../../lib/types';
import { Btn } from '../../components/ui';
import { MageAvatar } from '../../components/MageAvatar';
import { factStatusLabel, factStatusTone, type WorkbenchChapter } from '../../lib/workbenchChapter';
import { speakerLabelZh, type SpeakerRole } from '../../lib/speakerLabel';

const STATUSES: { id: string; label: string }[] = [
  { id: 'confirmed', label: '已确认' },
  { id: 'guessed', label: '推测' },
  { id: 'missing', label: '待确认' },
];

export function CaseEvidenceSide({
  facts,
  materials,
  chapter,
  mageLine,
  busy,
  isClosed,
  extraMat,
  setExtraMat,
  speaker,
  setSpeaker,
  onAddMaterial,
  onSaveFacts,
  onSaveMaterials,
}: {
  facts: Fact[];
  materials: Material[];
  chapter: WorkbenchChapter;
  mageLine: string;
  busy: boolean;
  isClosed: boolean;
  extraMat: string;
  setExtraMat: (v: string) => void;
  speaker: SpeakerRole | '';
  setSpeaker: (v: SpeakerRole | '') => void;
  onAddMaterial: () => void;
  onSaveFacts: (facts: Fact[]) => void;
  onSaveMaterials: (materials: Material[]) => void;
}) {
  const [editingFact, setEditingFact] = useState<number | null>(null);
  const [factDraft, setFactDraft] = useState('');
  const [editingMat, setEditingMat] = useState<string | null>(null);
  const [matDraft, setMatDraft] = useState('');
  const [addingFact, setAddingFact] = useState(false);
  const [newFact, setNewFact] = useState('');
  const [localFacts, setLocalFacts] = useState(facts);
  const [localMats, setLocalMats] = useState(materials);

  useEffect(() => {
    if (editingFact === null && !addingFact) setLocalFacts(facts);
  }, [facts, editingFact, addingFact]);

  useEffect(() => {
    if (editingMat === null) setLocalMats(materials);
  }, [materials, editingMat]);

  const patchFact = (i: number, next: Fact) => {
    const list = localFacts.map((f, idx) => (idx === i ? next : f));
    setLocalFacts(list);
    onSaveFacts(list);
  };

  const patchMats = (list: Material[]) => {
    setLocalMats(list);
    onSaveMaterials(list);
  };

  return (
    <aside className="workbench-side" data-testid="evidence-side">
      <h3>马哥在侧</h3>
      <div className="side-card" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <MageAvatar mood={chapter === 'act' || chapter === 'follow' ? 'guide' : 'think'} size={48} />
        <p style={{ margin: 0, fontWeight: 600, fontSize: 13 }}>{mageLine}</p>
      </div>

      <h3>材料</h3>
      <p className="side-hint">点文字改，点标签换状态。不一定要跟马哥说。</p>
      {localMats.length === 0 && <div className="side-card muted">还没有材料。下方可补。</div>}
      {localMats.map((m) => (
        <div key={m.id} className="side-card ev-card" data-testid="material-item">
          <span className="pill">
            {speakerLabelZh(m.parsed) !== '材料' ? speakerLabelZh(m.parsed) : m.kind}
          </span>
          {editingMat === m.id ? (
            <textarea
              rows={3}
              value={matDraft}
              onChange={(e) => setMatDraft(e.target.value)}
              onBlur={() => {
                const t = matDraft.trim();
                setEditingMat(null);
                if (busy || !t || t === m.raw) return;
                patchMats(localMats.map((x) => (x.id === m.id ? { ...x, raw: t } : x)));
              }}
              autoFocus
            />
          ) : (
            <div
              className="ev-text"
              onClick={() => {
                if (isClosed) return;
                setEditingMat(m.id);
                setMatDraft(m.raw);
              }}
            >
              {m.raw.slice(0, 280)}
              {m.raw.length > 280 ? '…' : ''}
            </div>
          )}
          {!isClosed && (
            <div className="ev-tools">
              <button
                type="button"
                onClick={() => {
                  setEditingMat(m.id);
                  setMatDraft(m.raw);
                }}
              >
                改原文
              </button>
              <button
                type="button"
                onClick={() => patchMats(localMats.filter((x) => x.id !== m.id))}
              >
                删掉
              </button>
            </div>
          )}
        </div>
      ))}
      {!isClosed && (
        <div className="side-card" data-testid="materials-add">
          <textarea
            rows={2}
            placeholder="补材料（再贴一段聊天）…"
            value={extraMat}
            onChange={(e) => setExtraMat(e.target.value)}
            disabled={busy}
          />
          <div className="chip-grid" style={{ margin: '6px 0' }}>
            <button
              type="button"
              className={speaker === 'me' ? 'chip active' : 'chip'}
              onClick={() => setSpeaker(speaker === 'me' ? '' : 'me')}
            >
              主要是我
            </button>
            <button
              type="button"
              className={speaker === 'other' ? 'chip active' : 'chip'}
              onClick={() => setSpeaker(speaker === 'other' ? '' : 'other')}
            >
              主要是对方
            </button>
          </div>
          <Btn size="sm" onClick={onAddMaterial} disabled={!extraMat.trim() || busy}>
            补进材料
          </Btn>
        </div>
      )}

      <h3>判断依据</h3>
      {localFacts.length === 0 && <div className="side-card muted">暂无事实条</div>}
      {localFacts.map((f, i) => (
        <div key={`${i}-${f.text.slice(0, 12)}`} className="side-card ev-card">
          <span className={`fact-status ${factStatusTone(f.status)}`}>{factStatusLabel(f.status)}</span>
          {editingFact === i ? (
            <textarea
              rows={2}
              value={factDraft}
              onChange={(e) => setFactDraft(e.target.value)}
              onBlur={() => {
                const t = factDraft.trim();
                setEditingFact(null);
                if (busy || !t || t === f.text) return;
                patchFact(i, { ...f, text: t });
              }}
              autoFocus
            />
          ) : (
            <span
              className="ev-text"
              onClick={() => {
                if (isClosed) return;
                setEditingFact(i);
                setFactDraft(f.text);
              }}
            >
              {f.text}
            </span>
          )}
          {!isClosed && (
            <div className="ev-tools">
              {STATUSES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={factStatusTone(f.status) === s.id || f.status === s.id ? 'on' : ''}
                  disabled={busy}
                  onClick={() => patchFact(i, { ...f, status: s.id })}
                >
                  {s.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setEditingFact(i);
                  setFactDraft(f.text);
                }}
              >
                改文字
              </button>
              <button
                type="button"
                onClick={() => {
                  const list = localFacts.filter((_, idx) => idx !== i);
                  setLocalFacts(list);
                  onSaveFacts(list);
                }}
              >
                不是这条
              </button>
            </div>
          )}
        </div>
      ))}
      {!isClosed && (
        addingFact ? (
          <div className="side-card">
            <textarea
              rows={2}
              value={newFact}
              onChange={(e) => setNewFact(e.target.value)}
              placeholder="补一条依据…"
              autoFocus
            />
            <div className="ev-tools">
              <button
                type="button"
                className="on"
                onClick={() => {
                  const t = newFact.trim();
                  if (!t) return;
                  const list = [...localFacts, { status: 'confirmed', text: t, options: [] }];
                  setLocalFacts(list);
                  onSaveFacts(list);
                  setNewFact('');
                  setAddingFact(false);
                }}
              >
                记下
              </button>
              <button type="button" onClick={() => setAddingFact(false)}>
                取消
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="ev-add" onClick={() => setAddingFact(true)}>
            + 补一条依据
          </button>
        )
      )}
    </aside>
  );
}
