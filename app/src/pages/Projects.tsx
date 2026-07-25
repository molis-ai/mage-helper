import { useEffect, useState } from 'react';
import {
  createProjectManual,
  deleteProject,
  getProjectDetail,
  linkProjectToCase,
  listCases,
  listProjects,
  unlinkProjectFromCase,
  upsertProject,
  type Case,
  type Project,
  type ProjectDetail,
} from '../lib/ipc';
import { MageAvatar } from '../components/MageAvatar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Btn, Select, StatusLabel } from '../components/ui';
import type { Route } from '../lib/types';

type Pane = 'empty' | 'create' | 'detail';

export function Projects({
  detailId,
  fromCaseId,
  fromTitle,
  navigate,
}: {
  detailId?: string;
  fromCaseId?: string;
  fromTitle?: string;
  navigate: (r: Route) => void;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [riskInput, setRiskInput] = useState('');
  const [blockerInput, setBlockerInput] = useState('');
  const [editGoal, setEditGoal] = useState('');
  const [editRisks, setEditRisks] = useState<string[]>([]);
  const [editBlockers, setEditBlockers] = useState<string[]>([]);
  const [editDecisions, setEditDecisions] = useState<string[]>([]);
  const [decisionInput, setDecisionInput] = useState('');
  const [allCases, setAllCases] = useState<Case[]>([]);
  const [linkCaseId, setLinkCaseId] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [forceCreate, setForceCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [acting, setActing] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Project | null>(null);

  const pane: Pane = forceCreate ? 'create' : detailId ? 'detail' : 'empty';

  const flashOk = (m: string) => {
    setOk(m);
    setTimeout(() => setOk(null), 1800);
  };

  const refresh = async () => {
    try {
      setProjects(await listProjects());
    } catch (e) {
      setErr(`项目列表加载失败：${String(e)}`);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  useEffect(() => {
    if (pane === 'empty') return;
    listCases()
      .then(setAllCases)
      .catch((e) => setErr(`事情列表加载失败：${String(e)}`));
  }, [pane]);

  useEffect(() => {
    if (!detailId) {
      setDetail(null);
      return;
    }
    setForceCreate(false);
    getProjectDetail(detailId)
      .then((d) => {
        setDetail(d);
        setEditGoal(d.project.goalOneLiner || '');
        setEditRisks(d.project.risks || []);
        setEditBlockers(d.project.blockers || []);
        setEditDecisions(d.project.decisions || []);
      })
      .catch((e) => {
        setDetail(null);
        setErr(String(e));
      });
  }, [detailId]);

  const goCreate = () => {
    setErr(null);
    setForceCreate(true);
  };

  const open = (p: Project) => {
    setForceCreate(false);
    navigate({
      name: 'projectsDetail',
      id: p.id,
      fromCaseId,
      fromTitle,
    });
  };

  const requestDelete = (p: Project) => {
    setErr(null);
    setPendingDelete(p);
  };

  const confirmDelete = async () => {
    const p = pendingDelete;
    if (!p) return;
    setErr(null);
    setDeletingId(p.id);
    try {
      await deleteProject(p.id);
      setPendingDelete(null);
      if (detailId === p.id) {
        setDetail(null);
        navigate({ name: 'projects' });
      }
      await refresh();
      flashOk(`已删除「${p.name}」`);
    } catch (e) {
      setErr(`删除失败：${String(e)}`);
      setPendingDelete(null);
    } finally {
      setDeletingId(null);
    }
  };

  const add = async () => {
    if (!name.trim()) return;
    setErr(null);
    setSaving(true);
    try {
      const p = await createProjectManual(name.trim(), goal.trim(), [], [], []);
      setName('');
      setGoal('');
      setForceCreate(false);
      await refresh();
      navigate({ name: 'projectsDetail', id: p.id, fromCaseId, fromTitle });
      flashOk('项目已创建');
    } catch (e) {
      setErr(String(e));
    } finally {
      setSaving(false);
    }
  };

  const saveDetail = async () => {
    if (!detail) return;
    setErr(null);
    setSaving(true);
    try {
      await upsertProject({
        ...detail.project,
        goalOneLiner: editGoal,
        risks: editRisks,
        blockers: editBlockers,
        decisions: editDecisions,
        caseIds: detail.project.caseIds || [],
        updatedAt: new Date().toISOString(),
      });
      setDetail(await getProjectDetail(detail.project.id));
      await refresh();
      flashOk('项目已保存');
    } catch (e) {
      setErr(String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page entity-page">
      <ConfirmDialog
        open={!!pendingDelete}
        title={pendingDelete ? `删除项目「${pendingDelete.name}」？` : ''}
        body="关联会从事情上解绑，不可恢复。"
        busy={!!deletingId}
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />
      {fromCaseId && (
        <button
          type="button"
          className="btn ghost sm back-link"
          onClick={() => navigate({ name: 'case', id: fromCaseId })}
        >
          ← 返回事情 · {fromTitle || '工作台'}
        </button>
      )}

      <header className="page-header entity-header">
        <div>
          <h1>项目</h1>
          <p className="sub">左侧列表 · 右侧新建或详情</p>
        </div>
        <Btn size="sm" variant="primary" onClick={goCreate}>
          + 新建
        </Btn>
      </header>

      {ok && <div className="banner">✓ {ok}</div>}
      {err && <div className="error">{err}</div>}

      <div className="master-detail">
        <aside className="master-col">
          <div className="panel master-col-panel">
            <div className="master-col-head">
              <span className="col-label">全部项目</span>
              <span className="col-count">{projects.length}</span>
            </div>
            <div className="master-col-scroll">
              {projects.length === 0 ? (
                <div className="master-empty">
                  <p className="muted">还没有项目</p>
                  <Btn size="sm" variant="primary" onClick={goCreate}>
                    在右侧新建
                  </Btn>
                </div>
              ) : (
                <ul className="master-list">
                  {projects.map((p) => (
                    <li key={p.id}>
                      <div
                        className={`master-item ${
                          detailId === p.id && pane === 'detail' ? 'is-active' : ''
                        }`}
                      >
                        <button type="button" className="master-item-main" onClick={() => open(p)}>
                          <div className="master-item-title">
                            <strong>{p.name}</strong>
                          </div>
                          <span className="muted small master-item-sub">
                            {p.goalOneLiner || '无目标'}
                            {(p.risks?.length || 0) > 0 ? ` · ${p.risks.length} 风险` : ''}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="master-item-del"
                          title="删除"
                          disabled={deletingId === p.id}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            requestDelete(p);
                          }}
                        >
                          {deletingId === p.id ? '…' : '×'}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </aside>

        <section className="detail-col">
          {pane === 'create' && (
            <div className="panel panel-primary detail-pane">
              <div className="detail-pane-head">
                <h2>新建项目</h2>
                <Btn size="sm" variant="ghost" onClick={() => setForceCreate(false)}>
                  取消
                </Btn>
              </div>
              <div className="detail-pane-body">
                <label className="field">
                  名称 *
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    autoFocus
                    placeholder="项目名"
                  />
                </label>
                <label className="field">
                  一句话目标
                  <input
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                    placeholder="这事要成什么"
                  />
                </label>
              </div>
              <div className="row-actions sticky-actions">
                <Btn variant="primary" disabled={!name.trim() || saving} onClick={add}>
                  {saving ? '创建中…' : '创建并打开详情'}
                </Btn>
              </div>
            </div>
          )}

          {pane === 'detail' && detail && (
            <div className="panel detail-pane">
              <div className="detail-pane-head">
                <div>
                  <h2 className="detail-title">{detail.project.name}</h2>
                  <p className="muted small" style={{ margin: '2px 0 0' }}>
                    进展：开放 {detail.openCount} · 已结束 {detail.resolvedCount}
                  </p>
                </div>
              </div>
              <div className="detail-pane-body">
                <label className="field" style={{ marginTop: 0 }}>
                  目标
                  <input value={editGoal} onChange={(e) => setEditGoal(e.target.value)} />
                </label>

                <div className="detail-block">
                  <h3>风险</h3>
                  <ul className="chip-edit-list">
                    {editRisks.map((r, i) => (
                      <li key={i}>
                        {r}{' '}
                        <button
                          type="button"
                          className="linkish"
                          onClick={() => setEditRisks((xs) => xs.filter((_, j) => j !== i))}
                        >
                          删
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="reply-bar">
                    <input
                      value={riskInput}
                      onChange={(e) => setRiskInput(e.target.value)}
                      placeholder="加风险"
                    />
                    <Btn
                      size="sm"
                      onClick={() => {
                        if (riskInput.trim()) {
                          setEditRisks((r) => [...r, riskInput.trim()]);
                          setRiskInput('');
                        }
                      }}
                    >
                      加
                    </Btn>
                  </div>
                </div>

                <div className="detail-block">
                  <h3>卡点</h3>
                  <ul className="chip-edit-list">
                    {editBlockers.map((r, i) => (
                      <li key={i}>
                        {r}{' '}
                        <button
                          type="button"
                          className="linkish"
                          onClick={() => setEditBlockers((xs) => xs.filter((_, j) => j !== i))}
                        >
                          删
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="reply-bar">
                    <input
                      value={blockerInput}
                      onChange={(e) => setBlockerInput(e.target.value)}
                      placeholder="加卡点"
                    />
                    <Btn
                      size="sm"
                      onClick={() => {
                        if (blockerInput.trim()) {
                          setEditBlockers((r) => [...r, blockerInput.trim()]);
                          setBlockerInput('');
                        }
                      }}
                    >
                      加
                    </Btn>
                  </div>
                </div>

                <div className="detail-block">
                  <h3>待决策</h3>
                  <ul className="chip-edit-list">
                    {editDecisions.map((r, i) => (
                      <li key={i}>
                        {r}{' '}
                        <button
                          type="button"
                          className="linkish"
                          onClick={() => setEditDecisions((xs) => xs.filter((_, j) => j !== i))}
                        >
                          删
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="reply-bar">
                    <input
                      value={decisionInput}
                      onChange={(e) => setDecisionInput(e.target.value)}
                      placeholder="加决策点"
                    />
                    <Btn
                      size="sm"
                      onClick={() => {
                        if (decisionInput.trim()) {
                          setEditDecisions((r) => [...r, decisionInput.trim()]);
                          setDecisionInput('');
                        }
                      }}
                    >
                      加
                    </Btn>
                  </div>
                </div>

                <div className="detail-block relations-block">
                  <h3>关联事情</h3>
                  {detail.relatedCases.length === 0 && <p className="muted">暂无</p>}
                  <ul className="master-list compact">
                    {detail.relatedCases.map((c) => (
                      <li key={c.id}>
                        <div className="master-item">
                          <button
                            type="button"
                            className="master-item-main"
                            onClick={() => navigate({ name: 'case', id: c.id })}
                          >
                            <div className="master-item-title">
                              <StatusLabel status={c.status} />
                              <strong>{c.title}</strong>
                            </div>
                            <span className="muted small">{c.goal || '—'}</span>
                          </button>
                          <Btn
                            size="sm"
                            variant="ghost"
                            disabled={acting}
                            onClick={async () => {
                              setErr(null);
                              setActing(true);
                              try {
                                await unlinkProjectFromCase(c.id, detail.project.id);
                                setDetail(await getProjectDetail(detail.project.id));
                                await refresh();
                                flashOk('已解绑');
                              } catch (e) {
                                setErr(String(e));
                              } finally {
                                setActing(false);
                              }
                            }}
                          >
                            解绑
                          </Btn>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div className="reply-bar" style={{ marginTop: 10 }}>
                    <Select size="sm" value={linkCaseId} onChange={(e) => setLinkCaseId(e.target.value)}>
                      <option value="">挂到事情…</option>
                      {allCases.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title}
                        </option>
                      ))}
                    </Select>
                    <Btn
                      size="sm"
                      disabled={!linkCaseId || acting}
                      onClick={async () => {
                        setErr(null);
                        setActing(true);
                        try {
                          await linkProjectToCase(linkCaseId, detail.project.id);
                          setLinkCaseId('');
                          setDetail(await getProjectDetail(detail.project.id));
                          await refresh();
                          flashOk('已绑定');
                        } catch (e) {
                          setErr(String(e));
                        } finally {
                          setActing(false);
                        }
                      }}
                    >
                      绑定
                    </Btn>
                  </div>
                </div>
              </div>
              <div className="row-actions sticky-actions">
                <Btn size="sm" variant="primary" disabled={saving} onClick={saveDetail}>
                  {saving ? '保存中…' : '保存项目'}
                </Btn>
                <Btn
                  size="sm"
                  variant="coral"
                  disabled={deletingId === detail.project.id}
                  onClick={() => requestDelete(detail.project)}
                >
                  删除
                </Btn>
              </div>
            </div>
          )}

          {pane === 'detail' && detailId && !detail && (
            <div className="panel detail-pane">
              <div className="detail-placeholder">
                <p className="muted">加载项目…</p>
              </div>
            </div>
          )}

          {pane === 'empty' && (
            <div className="panel detail-pane">
              <div className="detail-pane-head">
                <h2>详情</h2>
              </div>
              <div className="detail-placeholder">
                <MageAvatar size={64} mood="guide" />
                <p>
                  {projects.length === 0
                    ? '点「+ 新建」，在右侧建项目。'
                    : '从左侧点一个项目，右侧展开详情。'}
                </p>
                <div className="row-actions" style={{ justifyContent: 'center' }}>
                  <Btn size="sm" variant="primary" onClick={goCreate}>
                    + 新建项目
                  </Btn>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
