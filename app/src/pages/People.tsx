import { useEffect, useState } from 'react';
import {
  createPersonManual,
  deletePerson,
  getPersonDetail,
  listCases,
  linkPersonToCase,
  listPersons,
  unlinkPersonFromCase,
  upsertPerson,
  type Case,
  type Person,
  type PersonDetail,
} from '../lib/ipc';
import { MageAvatar } from '../components/MageAvatar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Btn, Pill, StatusLabel } from '../components/ui';
import type { Route } from '../lib/types';

/** 右栏：空态 | 新建表单 | 详情 */
type Pane = 'empty' | 'create' | 'detail';

export function People({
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
  const [persons, setPersons] = useState<Person[]>([]);
  const [detail, setDetail] = useState<PersonDetail | null>(null);
  const [how, setHow] = useState('');
  const [cares, setCares] = useState('');
  const [notes, setNotes] = useState('');
  const [role, setRole] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('');
  const [newHow, setNewHow] = useState('');
  const [newCares, setNewCares] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [allCases, setAllCases] = useState<Case[]>([]);
  const [linkCaseId, setLinkCaseId] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  /** 用户主动点「新建」时优先 create；否则跟 detailId */
  const [forceCreate, setForceCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [acting, setActing] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Person | null>(null);

  const pane: Pane = forceCreate ? 'create' : detailId ? 'detail' : 'empty';

  const flashOk = (m: string) => {
    setOk(m);
    setTimeout(() => setOk(null), 1800);
  };

  const refreshList = async () => {
    try {
      setPersons(await listPersons());
    } catch (e) {
      setErr(`人物列表加载失败：${String(e)}`);
    }
  };

  useEffect(() => {
    refreshList();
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
    getPersonDetail(detailId)
      .then((d) => {
        setDetail(d);
        setHow(d.person.howToWork || '');
        setCares(d.person.caresAbout || '');
        setNotes(d.person.notes || '');
        setRole(d.person.roleHint || '');
      })
      .catch((e) => {
        setDetail(null);
        setErr(String(e));
      });
  }, [detailId]);

  const goCreate = () => {
    // 不 navigate：在详情态也只切换右栏，避免整页 remount 丢表单
    setErr(null);
    setForceCreate(true);
  };

  const open = (p: Person) => {
    setForceCreate(false);
    navigate({ name: 'peopleDetail', id: p.id, fromCaseId, fromTitle });
  };

  const requestDelete = (p: Person) => {
    setErr(null);
    setPendingDelete(p);
  };

  const confirmDelete = async () => {
    const p = pendingDelete;
    if (!p) return;
    setErr(null);
    setDeletingId(p.id);
    try {
      await deletePerson(p.id);
      setPendingDelete(null);
      if (detailId === p.id) {
        setDetail(null);
        navigate({ name: 'people' });
      }
      await refreshList();
      flashOk(`已删除「${p.name}」`);
    } catch (e) {
      setErr(`删除失败：${String(e)}`);
      setPendingDelete(null);
    } finally {
      setDeletingId(null);
    }
  };

  const save = async () => {
    if (!detail) return;
    setErr(null);
    setSaving(true);
    try {
      const next = await upsertPerson({
        ...detail.person,
        roleHint: role,
        howToWork: how,
        caresAbout: cares,
        notes,
        caseIds: detail.person.caseIds || [],
        candidateUpdates: detail.person.candidateUpdates || [],
        updatedAt: new Date().toISOString(),
      });
      setDetail(await getPersonDetail(next.id));
      await refreshList();
      flashOk('画像已保存');
    } catch (e) {
      setErr(String(e));
    } finally {
      setSaving(false);
    }
  };

  const create = async () => {
    setErr(null);
    setSaving(true);
    try {
      const p = await createPersonManual(newName, newRole, newHow, newCares, newNotes);
      setNewName('');
      setNewRole('');
      setNewHow('');
      setNewCares('');
      setNewNotes('');
      setForceCreate(false);
      await refreshList();
      navigate({ name: 'peopleDetail', id: p.id, fromCaseId, fromTitle });
      flashOk('人物已创建');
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
        title={pendingDelete ? `删除人物「${pendingDelete.name}」？` : ''}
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
          <h1>人物</h1>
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
              <span className="col-label">全部人物</span>
              <span className="col-count">{persons.length}</span>
            </div>
            <div className="master-col-scroll">
              {persons.length === 0 ? (
                <div className="master-empty">
                  <p className="muted">还没有人物</p>
                  <Btn size="sm" variant="primary" onClick={goCreate}>
                    在右侧新建
                  </Btn>
                </div>
              ) : (
                <ul className="master-list">
                  {persons.map((p) => (
                    <li key={p.id}>
                      <div
                        className={`master-item ${
                          detailId === p.id && pane === 'detail' ? 'is-active' : ''
                        }`}
                      >
                        <button type="button" className="master-item-main" onClick={() => open(p)}>
                          <div className="master-item-title">
                            <Pill tone="hi">人物</Pill>
                            <strong>{p.name}</strong>
                          </div>
                          <span className="muted small master-item-sub">
                            {p.roleHint || p.caresAbout || p.howToWork || '待补画像'}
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
                <h2>新建人物</h2>
                <Btn size="sm" variant="ghost" onClick={() => setForceCreate(false)}>
                  取消
                </Btn>
              </div>
              <div className="detail-pane-body">
                <label className="field">
                  姓名 *
                  <input
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    autoFocus
                    placeholder="怎么称呼"
                  />
                </label>
                <label className="field">
                  角色
                  <input
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value)}
                    placeholder="老板 / 产品 / 跨团队…"
                  />
                </label>
                <label className="field">
                  怎么合作
                  <textarea
                    rows={2}
                    value={newHow}
                    onChange={(e) => setNewHow(e.target.value)}
                    placeholder="好说话？要书面确认？"
                  />
                </label>
                <label className="field">
                  现在关心什么
                  <input value={newCares} onChange={(e) => setNewCares(e.target.value)} />
                </label>
                <label className="field">
                  备注
                  <textarea rows={2} value={newNotes} onChange={(e) => setNewNotes(e.target.value)} />
                </label>
              </div>
              <div className="row-actions sticky-actions">
                <Btn variant="primary" disabled={!newName.trim() || saving} onClick={create}>
                  {saving ? '创建中…' : '创建并打开画像'}
                </Btn>
              </div>
            </div>
          )}

          {pane === 'detail' && detail && (
            <div className="panel detail-pane">
              <div className="detail-pane-head">
                <div>
                  <h2 className="detail-title">{detail.person.name}</h2>
                  <p className="muted small" style={{ margin: '2px 0 0' }}>
                    合作 · 状态 · 依据 · 关联事情
                  </p>
                </div>
              </div>
              <div className="detail-pane-body">
                <div className="detail-block" style={{ borderTop: 'none', paddingTop: 0, marginTop: 0 }}>
                  <h3>① 怎么合作</h3>
                  <label className="field">
                    角色
                    <input value={role} onChange={(e) => setRole(e.target.value)} />
                  </label>
                  <label className="field">
                    合作方式
                    <textarea rows={2} value={how} onChange={(e) => setHow(e.target.value)} />
                  </label>
                </div>

                <div className="detail-block">
                  <h3>② 现在关心什么</h3>
                  <textarea rows={2} value={cares} onChange={(e) => setCares(e.target.value)} />
                </div>

                <div className="detail-block">
                  <h3>③ 依据与备注</h3>
                  <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
                  <ul className="update-log">
                    {(detail.person.candidateUpdates || []).length === 0 && (
                      <li className="muted">尚无流水</li>
                    )}
                    {(detail.person.candidateUpdates || []).map((u, i) => (
                      <li key={i}>{u}</li>
                    ))}
                  </ul>
                </div>

                <div className="detail-block relations-block">
                  <h3>关联事情</h3>
                  {detail.relatedCases.length === 0 && <p className="muted">暂无挂接</p>}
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
                          </button>
                          <Btn
                            size="sm"
                            variant="ghost"
                            disabled={acting}
                            onClick={async () => {
                              setErr(null);
                              setActing(true);
                              try {
                                await unlinkPersonFromCase(c.id, detail.person.id);
                                setDetail(await getPersonDetail(detail.person.id));
                                await refreshList();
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
                    <select value={linkCaseId} onChange={(e) => setLinkCaseId(e.target.value)}>
                      <option value="">挂到事情…</option>
                      {allCases.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title}
                        </option>
                      ))}
                    </select>
                    <Btn
                      size="sm"
                      disabled={!linkCaseId || acting}
                      onClick={async () => {
                        setErr(null);
                        setActing(true);
                        try {
                          await linkPersonToCase(linkCaseId, detail.person.id);
                          setLinkCaseId('');
                          setDetail(await getPersonDetail(detail.person.id));
                          await refreshList();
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
                <Btn size="sm" variant="primary" disabled={saving} onClick={save}>
                  {saving ? '保存中…' : '保存画像'}
                </Btn>
                <Btn
                  size="sm"
                  variant="coral"
                  disabled={deletingId === detail.person.id}
                  onClick={() => requestDelete(detail.person)}
                >
                  删除
                </Btn>
              </div>
            </div>
          )}

          {pane === 'detail' && detailId && !detail && (
            <div className="panel detail-pane">
              <div className="detail-placeholder">
                <p className="muted">加载画像…</p>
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
                  {persons.length === 0
                    ? '点「+ 新建」，在右侧建档。'
                    : '从左侧点一个人，右侧展开画像。'}
                </p>
                <div className="row-actions" style={{ justifyContent: 'center' }}>
                  <Btn size="sm" variant="primary" onClick={goCreate}>
                    + 新建人物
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
