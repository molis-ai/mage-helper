import { memo, useCallback, useEffect, useState } from 'react';
import {
  createManualCase,
  deleteCase,
  listCaseGroups,
  type Case,
  type CaseGroups,
} from '../lib/ipc';
import type { Route } from '../lib/types';
import { MageBubble } from '../components/MageAvatar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Btn, StatusLabel } from '../components/ui';

const Section = memo(function Section({
  title,
  items,
  navigate,
  onDelete,
  deletingId,
  empty,
}: {
  title: string;
  items: Case[];
  navigate: (r: Route) => void;
  onDelete: (c: Case) => void;
  deletingId: string | null;
  empty?: string;
}) {
  if (!items.length) {
    return empty ? (
      <section className="panel">
        <h2>{title}</h2>
        <p className="muted" style={{ fontWeight: 600 }}>
          {empty}
        </p>
      </section>
    ) : null;
  }
  return (
    <section className="panel" style={{ paddingTop: 10 }}>
      <h2>
        {title} · {items.length}
      </h2>
      <ul className="case-queue">
        {items.map((c) => (
          <li key={c.id}>
            <div className="entity-row">
              <button
                type="button"
                className="case-queue-item entity-row-main"
                onClick={() => navigate({ name: 'case', id: c.id })}
              >
                <StatusLabel status={c.status} />
                <strong>{c.title}</strong>
                <span className="muted">
                  {c.goal || c.userNotes || c.advice?.steps?.[0] || c.input?.slice(0, 40) || c.updatedAt}
                </span>
              </button>
              <Btn
                size="sm"
                variant="coral"
                disabled={deletingId === c.id}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onDelete(c);
                }}
              >
                {deletingId === c.id ? '…' : '删除'}
              </Btn>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
});

export function Cases({
  navigate,
  embedded = false,
}: {
  navigate: (r: Route) => void;
  /** 嵌在「事情」Tab 内时隐藏外层 page 壳 */
  embedded?: boolean;
}) {
  const [groups, setGroups] = useState<CaseGroups | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('');
  const [notes, setNotes] = useState('');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Case | null>(null);

  const refresh = () =>
    listCaseGroups()
      .then(setGroups)
      .catch((e) => setErr(String(e)));

  useEffect(() => {
    refresh();
  }, []);

  const create = async () => {
    if (!title.trim() && !input.trim() && !notes.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const c = await createManualCase(
        title.trim() || input.trim().slice(0, 24) || '手动事情',
        goal.trim(),
        notes.trim(),
        input.trim() || notes.trim(),
      );
      setTitle('');
      setGoal('');
      setNotes('');
      setInput('');
      setShowCreate(false);
      navigate({ name: 'case', id: c.id });
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const requestDelete = useCallback((c: Case) => {
    setErr(null);
    setPendingDelete(c);
  }, []);

  const confirmDelete = async () => {
    const c = pendingDelete;
    if (!c) return;
    setErr(null);
    setDeletingId(c.id);
    try {
      await deleteCase(c.id);
      setPendingDelete(null);
      await refresh();
      setOk(`已删除「${c.title || '未命名'}」`);
      setTimeout(() => setOk(null), 1600);
    } catch (e) {
      setErr(`删除失败：${String(e)}`);
      setPendingDelete(null);
    } finally {
      setDeletingId(null);
    }
  };

  const body = (
    <>
      <ConfirmDialog
        open={!!pendingDelete}
        title={pendingDelete ? `删除事情「${pendingDelete.title || '未命名'}」？` : ''}
        body="不可恢复。关联人物/项目上的挂接会一并清理。"
        busy={!!deletingId}
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />
      <header className="page-header">
        <div>
          <h1>{embedded ? '事情列表' : '事情'}</h1>
          <p className="sub">需要你行动 · 等别人 · 待补充 · 最近结束</p>
        </div>
        <div className="row-actions" style={{ marginTop: 0 }}>
          <Btn size="sm" variant="ghost" onClick={() => setShowCreate((v) => !v)}>
            {showCreate ? '收起' : '手记'}
          </Btn>
          <Btn variant="primary" onClick={() => navigate({ name: 'rescue' })}>
            救个急
          </Btn>
        </div>
      </header>
      <MageBubble mood="idle">点进工作台续上。列表可直接删除；主路径仍是救个急。</MageBubble>

      {ok && <div className="banner">{ok}</div>}
      {err && <div className="error">{err}</div>}

      {showCreate && (
        <section className="panel panel-primary">
          <h2>手动记一件事</h2>
          <label className="field">
            标题
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="一句话标题" />
          </label>
          <label className="field">
            目标
            <input value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="可选" />
          </label>
          <label className="field">
            你的判断 / 需求
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
          <label className="field">
            事情描述
            <textarea rows={2} value={input} onChange={(e) => setInput(e.target.value)} />
          </label>
          <Btn
            variant="primary"
            disabled={busy || (!title.trim() && !input.trim() && !notes.trim())}
            onClick={create}
          >
            创建并打开工作台
          </Btn>
        </section>
      )}

      {!groups && !err && <p className="muted">加载中…</p>}
      {groups && (
        <>
          <Section
            title="需要你行动"
            items={groups.needAction || []}
            navigate={navigate}
            onDelete={requestDelete}
            deletingId={deletingId}
            empty="没有待办。去救个急或点「手记」。"
          />
          <Section
            title="等别人"
            items={groups.waiting || []}
            navigate={navigate}
            onDelete={requestDelete}
            deletingId={deletingId}
          />
          <Section
            title="还差一句 / 分析中"
            items={groups.needInput || []}
            navigate={navigate}
            onDelete={requestDelete}
            deletingId={deletingId}
          />
          <Section
            title="最近结束"
            items={groups.recentlyResolved || []}
            navigate={navigate}
            onDelete={requestDelete}
            deletingId={deletingId}
          />
          <Section
            title="其他"
            items={groups.other || []}
            navigate={navigate}
            onDelete={requestDelete}
            deletingId={deletingId}
          />
        </>
      )}
    </>
  );

  if (embedded) {
    return <div className="matters-embed entity-page">{body}</div>;
  }
  return <div className="page entity-page">{body}</div>;
}
