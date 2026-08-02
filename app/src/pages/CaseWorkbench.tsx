import { useEffect, useState } from 'react';
import {
  abandonCase,
  addCaseMaterial,
  analyzeCase,
  caseFollowupStream,
  deleteCase,
  editCaseSpeech,
  generateAdvice,
  getCase,
  applyEntityEnrichment,
  applyPersonCandidate,
  createPersonManual,
  ensureProjectForCase,
  listPersons,
  listProjects,
  linkPersonToCase,
  linkProjectToCase,
  markCaseSent,
  setCaseUserNotes,
  suggestEntityEnrichment,
  unlinkPersonFromCase,
  unlinkProjectFromCase,
  restoreSpeech,
  reviseCaseWithReply,
  rewriteSpeech,
  setCaseGoal,
  setCaseIdeaRef,
  listIdeas,
  updateCaseFacts,
  type Person,
  type Project,
  type Idea,
} from '../lib/ipc';
import type { Case, EntityEnrichment, Fact, Route } from '../lib/types';
import { busyStageLabel, type WorkbenchStage } from '../lib/busyStage';
import { judgeForUi, speechForUi } from '../lib/adviceUi';
import { analyzeGate, canAutoGenerateAdvice } from '../lib/caseStatus';
import {
  filterEnrichForApply,
  personEnrichPreviewLine,
  projectEnrichPreviewLine,
} from '../lib/enrichUi';
import { pipelineNoteForUi, pipelineNoteIsLocalFallback } from '../lib/pipelineNoteUi';
import { MageAvatar } from '../components/MageAvatar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ShareModal } from '../components/ShareModal';
import { ResolveModal } from '../components/ResolveModal';
import { Btn, Select, StatusLabel, Toast } from '../components/ui';
import { CaseAdviceExtras } from './case/CaseAdviceExtras';
import { CaseMaterialsSide } from './case/CaseMaterialsSide';
import { speakerParsedTag, type SpeakerRole } from '../lib/speakerLabel';

const REWRITE_STYLES = ['更短', '更硬', '更软', '更口语'];
type DockMode = 'reply' | 'fact' | 'ask';

const DEFAULT_INTENT_OPTIONS = [
  '两件都做，帮我排先后',
  '保住核心目标，其他可以降级',
  '我不想接这件事',
  '先比较不同选择',
];

function factFallbackOptions(text: string): string[] {
  const t = text.toLowerCase();
  if (/(哪一步|哪个环节|影响|挤掉|上线|发布|联调|测试)/.test(t)) {
    return ['联调', '测试回归', '发布准备', '还不确定'];
  }
  if (/(谁|对方|人物|关系|老板|同事|汇报)/.test(t)) {
    return ['老板 / 决策人', '平级协作', '需要对方配合', '还不确定'];
  }
  if (/(给谁|用途|文档|汇报|看)/.test(t)) {
    return ['老板自己看', '向上汇报', '跨团队同步', '还不确定'];
  }
  return ['是', '不是', '还不确定'];
}

function factQuestion(text: string): string {
  const cleaned = text.trim();
  if (!cleaned) return '这条信息是什么？';
  return cleaned.endsWith('？') || cleaned.endsWith('?') ? cleaned : `${cleaned}？`;
}

export function CaseWorkbench({
  id,
  provider,
  model,
  navigate,
  materialBump = 0,
}: {
  id: string;
  provider: string;
  model: string | null;
  navigate: (r: Route) => void;
  /** 壳层 drop/paste 加材料后递增，触发 reload */
  materialBump?: number;
}) {
  const [c, setC] = useState<Case | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [stage, setStage] = useState<WorkbenchStage>('idle');
  const busy = stage !== 'idle';
  const setBusy = (on: boolean) => setStage(on ? 'other' : 'idle');
  const runStage = async (s: WorkbenchStage, fn: () => Promise<void>) => {
    setErr(null);
    setStage(s);
    try {
      await fn();
    } catch (e) {
      setErr(String(e));
      throw e;
    } finally {
      setStage('idle');
    }
  };
  const [banner, setBanner] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [shareOpen, setShareOpen] = useState(false);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [dock, setDock] = useState<DockMode>('reply');
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState('');
  const [editingSpeech, setEditingSpeech] = useState(false);
  const [speechDraft, setSpeechDraft] = useState('');
  const [factDraft, setFactDraft] = useState('');
  const [askQ, setAskQ] = useState('');
  const [askA, setAskA] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [extraMat, setExtraMat] = useState('');
  const [matSpeaker, setMatSpeaker] = useState<SpeakerRole | ''>('');
  const [persons, setPersons] = useState<Person[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [ideaPick, setIdeaPick] = useState('');
  const [newProjectName, setNewProjectName] = useState('');
  const [userNotesDraft, setUserNotesDraft] = useState('');
  const [factAnswerDrafts, setFactAnswerDrafts] = useState<Record<number, string>>({});
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const [enrich, setEnrich] = useState<EntityEnrichment | null>(null);
  const [enrichOff, setEnrichOff] = useState<Set<string>>(new Set());
  const [newPersonName, setNewPersonName] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmAbandonOpen, setConfirmAbandonOpen] = useState(false);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 1600);
  };

  const refreshAssets = async () => {
    try {
      setPersons(await listPersons());
    } catch (e) {
      setErr(`人物列表加载失败：${String(e)}`);
    }
    try {
      setProjects(await listProjects());
    } catch (e) {
      setErr(`项目列表加载失败：${String(e)}`);
    }
    try {
      setIdeas(await listIdeas());
    } catch {
      /* ideas optional for idea-ref picker */
    }
  };

  /** 实体/关系操作统一：错误可见 + 刷新资产列表 */
  const runAsset = async (
    label: string,
    fn: () => Promise<Case | void>,
    refresh = true,
  ) => {
    try {
      await runStage('asset', async () => {
        const next = await fn();
        if (next) {
          setC(next);
          setUserNotesDraft(next.userNotes || userNotesDraft);
        }
        if (refresh) await refreshAssets();
        flash(label);
      });
    } catch {
      /* err already set */
    }
  };

  const load = async () => {
    setStage('loading');
    setErr(null);
    try {
      const caseObj = await getCase(id);
      setC(caseObj);
      setGoalDraft(caseObj.goal || '');
      setSpeechDraft(caseObj.advice?.speech || '');
      setUserNotesDraft(caseObj.userNotes || '');
      if (caseObj.status === 'waiting') setDock('reply');
      if (caseObj.status === 'need_input') {
        setDock('fact');
        setConfirmationOpen(true);
      }
      if (caseObj.status === 'need_intent') {
        setDock('ask');
        setConfirmationOpen(true);
      }
      if (
        caseObj.status === 'need_action' &&
        !caseObj.advice?.speech &&
        caseObj.goal
      ) {
        setStage('advice');
        try {
          const next = await generateAdvice(id, caseObj.goal, provider, model);
          setC(next);
          setSpeechDraft(next.advice?.speech || '');
        } catch (e) {
          setErr(String(e));
        }
      }
      await refreshAssets();
    } catch (e) {
      setErr(String(e));
    } finally {
      setStage('idle');
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (!materialBump) return;
    getCase(id)
      .then((caseObj) => {
        setC(caseObj);
        if (caseObj.status === 'need_input' || caseObj.status === 'need_intent') {
          setConfirmationOpen(true);
        }
        flash('材料已从拖放/粘贴加入');
      })
      .catch((e) => setErr(String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [materialBump]);

  if (!c) {
    return (
      <div className="page">
        {err ? (
          <div className="error">{err}</div>
        ) : (
          <div className="mage-row">
            <MageAvatar mood="think" bounce size={40} />
            <span className="muted">加载事情…</span>
          </div>
        )}
      </div>
    );
  }

  const pickIntent = async (goal: string) => {
    if (!goal.trim()) return;
    try {
      await runStage('confirm', async () => {
        const saved = await setCaseGoal(id, goal);
        setGoalDraft(goal);
        setC(saved);
        setConfirmationOpen(true);
        flash(
          (saved.facts || []).some((f) => f.status === 'missing')
            ? '目标已记下，还差事实确认'
            : '目标已记下，请确认后出方案',
        );
      });
    } catch {
      /* err set */
    }
  };

  const saveGoal = async () => {
    try {
      await runStage('advice', async () => {
        let next = await setCaseGoal(id, goalDraft);
        if (
          goalDraft.trim() &&
          canAutoGenerateAdvice(next.status) &&
          (!next.advice?.speech || next.goal !== c.goal)
        ) {
          next = await generateAdvice(id, goalDraft, provider, model);
        }
        setC(next);
        setSpeechDraft(next.advice?.speech || '');
        if (next.advice?.speech) setConfirmationOpen(false);
        setEditingGoal(false);
        flash('目标已更新');
      });
    } catch {
      /* err set */
    }
  };

  const copySpeech = async () => {
    const text = c.advice?.speech;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      flash('已复制');
    } catch {
      setErr('复制失败');
    }
  };

  const saveSpeech = async () => {
    setBusy(true);
    try {
      const next = await editCaseSpeech(id, speechDraft);
      setC(next);
      setEditingSpeech(false);
      flash('话术已改');
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const doRewrite = async (style: string) => {
    try {
      await runStage('rewrite', async () => {
        const next = await rewriteSpeech(id, style, provider, model);
        setC(next);
        setSpeechDraft(next.advice?.speech || '');
        flash(`${style} · 完成`);
      });
    } catch {
      /* err set */
    }
  };

  const sent = async () => {
    try {
      await runStage('other', async () => {
        setC(await markCaseSent(id));
        setBanner('好，这事进入「等他回」。有回复就贴回来。');
        setDock('reply');
        flash('已标记发出');
      });
    } catch {
      /* err set */
    }
  };

  const submitReply = async () => {
    if (!reply.trim()) return;
    try {
      await runStage('revise', async () => {
        const next = await reviseCaseWithReply(id, reply.trim(), provider, model);
        setC(next);
        setSpeechDraft(next.advice?.speech || '');
        setReply('');
        setBanner('已根据新回复更新（目标未变）');
        flash('已更新 v' + next.version);
      });
    } catch {
      /* err set */
    }
  };

  const addFact = async () => {
    if (!factDraft.trim()) return;
    setErr(null);
    setStage('other');
    try {
      const facts: Fact[] = [
        ...(c.facts || []),
        { status: 'confirmed', text: factDraft.trim(), options: [] },
      ];
      let next = await updateCaseFacts(id, facts);
      setC(next);
      setSpeechDraft(next.advice?.speech || '');
      setFactDraft('');
      setConfirmationOpen(true);
      flash(next.status === 'need_action' ? '事实已补，请确认后出方案' : '事实已补');
    } catch (e) {
      setErr(String(e));
    } finally {
      setStage('idle');
    }
  };

  const confirmFactAnswer = async (idx: number, answer: string) => {
    const normalized = answer.trim();
    if (!normalized) return;
    const current = c.facts?.[idx];
    if (!current) return;
    const facts = (c.facts || []).map((f, i) =>
      i === idx
        ? {
            ...f,
            status: 'confirmed',
            options: [],
            text: `${f.text.replace(/（用户确认：.*）$/, '')}（用户确认：${normalized}）`,
          }
        : f,
    );
    setStage('confirm');
    try {
      const next = await updateCaseFacts(id, facts);
      setC(next);
      setSpeechDraft(next.advice?.speech || '');
      setFactAnswerDrafts((prev) => {
        const copy = { ...prev };
        delete copy[idx];
        return copy;
      });
      setConfirmationOpen(true);
      flash(next.status === 'need_action' ? '这项已确认，可以出方案' : '这项已确认');
    } catch (e) {
      setErr(String(e));
    } finally {
      setStage('idle');
    }
  };

  const focusConfirmItem = (idx: number) => {
    setConfirmationOpen(true);
    window.setTimeout(() => {
      const node = document.getElementById(`confirm-fact-${idx}`);
      node?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      node?.querySelector<HTMLInputElement>('input, button')?.focus();
    }, 220);
  };

  const ask = async () => {
    if (!askQ.trim()) return;
    const q = askQ.trim();
    setBusy(true);
    setErr(null);
    setAskA(''); // 流式累加起点
    try {
      await caseFollowupStream(id, q, provider, model, (chunk) => {
        setAskA((prev) => (prev || '') + chunk);
      });
      flash('马哥回了（流式）');
    } catch (e) {
      setErr(String(e));
      if (!askA) {
        setAskA(null);
      }
    } finally {
      setBusy(false);
    }
  };

  const reanalyze = async () => {
    setErr(null);
    setStage('analyze');
    try {
      let next = await analyzeCase(id, provider, model);
      // 待补充 / 待确认意图停住；仅 need_action 自动给方案
      if (canAutoGenerateAdvice(next.status)) {
        setStage('advice');
        next = await generateAdvice(id, next.goal || null, provider, model);
      }
      setC(next);
      setSpeechDraft(next.advice?.speech || '');
      if (next.status === 'need_input') {
        setDock('fact');
        setConfirmationOpen(true);
      } else if (next.status === 'need_intent') {
        setDock('ask');
        setConfirmationOpen(true);
      } else if (next.advice?.speech) {
        setConfirmationOpen(false);
      }
      flash('已重拆');
    } catch (e) {
      setErr(String(e));
    } finally {
      setStage('idle');
    }
  };

  const addMat = async () => {
    if (!extraMat.trim()) return;
    try {
      await runStage('material', async () => {
        const next = await addCaseMaterial(id, {
          id: `mat-${Date.now()}`,
          kind: 'chat',
          raw: extraMat.trim(),
          parsed: speakerParsedTag(matSpeaker || 'unlabeled'),
          localOnly: true,
        });
        setC(next);
        setExtraMat('');
        setMatSpeaker('');
        flash('材料已加');
      });
    } catch {
      /* err set */
    }
  };

  const bindIdea = async (ideaId: string | null) => {
    try {
      await runStage('other', async () => {
        const next = await setCaseIdeaRef(id, ideaId);
        setC(next);
        setIdeaPick(next.ideaId || '');
        flash(ideaId ? '已挂方法参考' : '已清除方法参考');
      });
    } catch {
      /* err set */
    }
  };

  const doAbandon = () => setConfirmAbandonOpen(true);

  const doAbandonConfirm = async () => {
    try {
      await runStage('other', async () => {
        await abandonCase(id);
        setConfirmAbandonOpen(false);
        flash('已搁置');
        navigate({ name: 'cases' });
      });
    } catch {
      /* err set */
    }
  };

  const doDelete = async () => {
    try {
      await runStage('delete', async () => {
        await deleteCase(id);
        setConfirmDeleteOpen(false);
        navigate({ name: 'cases' });
      });
    } catch (e) {
      setErr(`删除失败：${String(e)}`);
      setConfirmDeleteOpen(false);
    }
  };

  const gate = analyzeGate(c);
  const isIntent = gate === 'need_intent';
  const isNeedInput = gate === 'need_input';
  const speechText = speechForUi(c.advice);
  const judgeText = judgeForUi(c.advice);
  const hasAdvice = Boolean(speechText);
  const isClosed = c.status === 'resolved' || c.status === 'abandoned';
  const factTone = (s: string) =>
    s === 'confirmed' ? 'confirmed' : s === 'missing' ? 'missing' : 'guessed';
  const factStatusLabel = (s: string) =>
    s === 'confirmed' ? '已确认' : s === 'missing' ? '待确认' : '马哥推测';
  const missingFacts = (c.facts || [])
    .map((fact, index) => ({ fact, index }))
    .filter(({ fact }) => fact.status === 'missing');
  const needsGoalConfirmation = !c.goal.trim() || c.needsIntent || isIntent;
  const showConfirmation = !isClosed && confirmationOpen;
  const requiredRemaining = missingFacts.length + (needsGoalConfirmation ? 1 : 0);
  const confirmationTotal = Math.max(1, (c.facts || []).length + 1);
  const confirmationDone =
    (!needsGoalConfirmation && c.goal.trim() ? 1 : 0) +
    (c.facts || []).filter((fact) => fact.status !== 'missing').length;
  const confirmationProgress = Math.round((confirmationDone / confirmationTotal) * 100);
  const intentOptions = c.intentOptions?.length ? c.intentOptions : DEFAULT_INTENT_OPTIONS;

  const generateFromConfirmation = async () => {
    if (requiredRemaining > 0 || !(c.goal || goalDraft).trim()) return;
    try {
      await runStage('advice', async () => {
        const next = await generateAdvice(id, c.goal || goalDraft, provider, model);
        setC(next);
        setSpeechDraft(next.advice?.speech || '');
        setConfirmationOpen(false);
        flash('确认完毕，方案已出');
      });
    } catch {
      /* err set */
    }
  };

  const primaryCopy = async () => {
    await copySpeech();
  };

  return (
    <div className="page workbench">
      <Toast show={!!toast}>{toast}</Toast>
      <ConfirmDialog
        open={confirmDeleteOpen}
        title="删除这件事情？"
        body="删除后不可恢复。人物/项目上的挂接会一并清理。"
        busy={busy}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={doDelete}
      />
      <ConfirmDialog
        open={confirmAbandonOpen}
        title="搁置这件事情？"
        body="搁置后不会出现在「今天」，但仍保留在事情列表里。"
        confirmLabel="确认搁置"
        busy={busy}
        onCancel={() => setConfirmAbandonOpen(false)}
        onConfirm={doAbandonConfirm}
      />

      <div className="workbench-grid">
        <div className="workbench-main">
            <div className="ws-topbar">
              <div>
                <div className="row-actions" style={{ marginTop: 0, gap: 4 }}>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => navigate({ name: 'today' })}
                  >
                    ← 今天
                  </button>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => navigate({ name: 'cases' })}
                  >
                    事情列表
                  </button>
                </div>
                <div className="title-block" style={{ marginTop: 6 }}>
                  <h1>{c.title || '事情工作台'}</h1>
                  <StatusLabel status={c.status} />
                  <span className="pill">v{c.version}</span>
                </div>
              </div>
              <div className="row-actions" style={{ marginTop: 0 }}>
                {!isClosed && (
                  <>
                    <Btn size="sm" onClick={reanalyze} disabled={busy}>
                      重拆局
                    </Btn>
                    <Btn size="sm" onClick={() => setResolveOpen(true)}>
                      结束沉淀
                    </Btn>
                    <Btn size="sm" variant="ghost" onClick={doAbandon}>
                      搁置
                    </Btn>
                  </>
                )}
                <Btn size="sm" variant="primary" onClick={() => setShareOpen(true)}>
                  分享卡
                </Btn>
                <Btn size="sm" variant="coral" onClick={() => setConfirmDeleteOpen(true)}>
                  删除
                </Btn>
              </div>
            </div>

            {banner && <div className="banner">{banner}</div>}
            {c.pipelineNote && (() => {
              const noteUi = pipelineNoteForUi(c.pipelineNote);
              const localish = pipelineNoteIsLocalFallback(c.pipelineNote);
              if (!noteUi) return null;
              return (
                <div
                  className="banner"
                  style={
                    localish
                      ? { background: 'var(--hi-soft)', borderColor: '#f0d070', color: '#6a4800' }
                      : undefined
                  }
                  data-testid="pipeline-note-ui"
                  title="过程摘要"
                >
                  {localish ? '注意：' : ''}
                  {noteUi}
                </div>
              );
            })()}
            {err && (
              <div className="error" data-testid="workbench-error" role="alert">
                {err}
              </div>
            )}
            {busy && busyStageLabel(stage) && (
              <div className="banner busy-stage" data-testid="workbench-busy" data-stage={stage}>
                <MageAvatar mood="think" size={28} bounce className="sm" />
                {busyStageLabel(stage)}
              </div>
            )}

            {showConfirmation && (
              <section className="confirmation-panel" data-testid="confirmation-workbench">
                <div className="confirmation-head">
                  <div>
                    <div className="confirmation-kicker">先把这件事对齐</div>
                    <h2>需要你确认</h2>
                    <p>
                      {isIntent
                        ? '我知道事情发生了什么，但你想保住什么还不明确。点一个最接近的，后面的方案和话术会完全不同。'
                        : '右边卡片里的待确认信息，我先搬到这里。大多数直接点选，只有没有合适答案时才需要输入。'}
                    </p>
                  </div>
                  <span className={requiredRemaining ? 'confirmation-count pending' : 'confirmation-count done'}>
                    {requiredRemaining ? `还差 ${requiredRemaining} 项` : '已对齐'}
                  </span>
                </div>

                <div className="confirmation-progress" aria-hidden="true">
                  <span
                    style={{
                      width: `${Math.max(8, Math.min(100, confirmationProgress))}%`,
                    }}
                  />
                </div>

                {needsGoalConfirmation && (
                  <div className="confirmation-item" id="confirm-goal">
                    <div className="confirmation-item-meta">
                      <span className="confirmation-index">目标</span>
                      <span className="confirmation-required">必须确认</span>
                    </div>
                    <h3>你这次最想保住什么？</h3>
                    <p className="confirmation-help">这会决定马哥是帮你排先后、争取降级，还是准备拒绝边界。</p>
                    <div className="confirmation-options">
                      {intentOptions.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          className={goalDraft === opt ? 'confirm-option selected' : 'confirm-option'}
                          disabled={busy}
                          aria-pressed={goalDraft === opt}
                          onClick={() => setGoalDraft(opt)}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                    <div className="confirmation-custom">
                      <input
                        value={intentOptions.includes(goalDraft) ? '' : goalDraft}
                        onChange={(e) => setGoalDraft(e.target.value)}
                        placeholder="都不是？补一句你的底线或顾虑…"
                        disabled={busy}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && goalDraft.trim() && !busy) {
                            e.preventDefault();
                            void pickIntent(goalDraft);
                          }
                        }}
                      />
                      <Btn
                        size="sm"
                        variant="primary"
                        disabled={busy || !goalDraft.trim()}
                        onClick={() => pickIntent(goalDraft)}
                      >
                        用这个目标
                      </Btn>
                    </div>
                  </div>
                )}

                {missingFacts.map(({ fact, index }) => {
                  const options = fact.options?.length ? fact.options : factFallbackOptions(fact.text);
                  const draft = factAnswerDrafts[index] || '';
                  return (
                    <div className="confirmation-item" id={`confirm-fact-${index}`} key={`confirm-${index}`}>
                      <div className="confirmation-item-meta">
                        <span className="confirmation-index">事实 {index + 1}</span>
                        <span className="confirmation-required">必须确认</span>
                      </div>
                      <h3>{factQuestion(fact.text)}</h3>
                      <p className="confirmation-help">选一个最接近的；这条答案会同步更新右侧事实卡片。</p>
                      <div className="confirmation-options">
                        {options.map((option) => (
                          <button
                            key={option}
                            type="button"
                            className={draft === option ? 'confirm-option selected' : 'confirm-option'}
                            disabled={busy}
                            aria-pressed={draft === option}
                            onClick={() => {
                              setFactAnswerDrafts((prev) => ({ ...prev, [index]: option }));
                            }}
                          >
                            {option}
                          </button>
                        ))}
                      </div>
                      <div className="confirmation-custom">
                        <input
                          value={draft}
                          onChange={(e) =>
                            setFactAnswerDrafts((prev) => ({ ...prev, [index]: e.target.value }))
                          }
                          placeholder="没有合适选项，补一句…"
                          disabled={busy}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && draft.trim() && !busy) {
                              e.preventDefault();
                              void confirmFactAnswer(index, draft);
                            }
                          }}
                        />
                        <Btn
                          size="sm"
                          variant="primary"
                          disabled={busy || !draft.trim()}
                          onClick={() => confirmFactAnswer(index, draft)}
                        >
                          确认这一项
                        </Btn>
                      </div>
                    </div>
                  );
                })}

                <div className="confirmation-footer">
                  <span className="muted small">
                    {requiredRemaining ? `还差 ${requiredRemaining} 项必须确认，完成后才会出最终方案。` : '信息已对齐，可以让马哥出最终方案。'}
                  </span>
                  {!hasAdvice && (
                    <Btn
                      variant="primary"
                      disabled={busy || requiredRemaining > 0 || !(c.goal || goalDraft).trim()}
                      onClick={generateFromConfirmation}
                    >
                      确认完毕，出方案和话术
                    </Btn>
                  )}
                </div>
              </section>
            )}

            {/* Goal */}
            <div className="goal">
              <div style={{ flex: 1 }}>
                <div className="lbl">用户诉求</div>
                {editingGoal ? (
                  <div className="row-actions" style={{ marginTop: 6 }}>
                    <input
                      style={{ flex: 1 }}
                      value={goalDraft}
                      onChange={(e) => setGoalDraft(e.target.value)}
                    />
                    <Btn size="sm" variant="primary" onClick={saveGoal}>
                      保存并重算
                    </Btn>
                    <Btn size="sm" variant="ghost" onClick={() => setEditingGoal(false)}>
                      取消
                    </Btn>
                  </div>
                ) : (
                  <div className="txt">
                    {c.goal || '（未设）'}{' '}
                    {!isClosed && (
                      <button
                        type="button"
                        className="linkish"
                        onClick={() => {
                          setGoalDraft(c.goal);
                          setEditingGoal(true);
                        }}
                      >
                        改
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {(!showConfirmation || userNotesDraft.trim()) && (
              <section className="panel user-notes-panel" style={{ maxWidth: 620 }}>
                <h2>补充你的底线（可选）</h2>
                <p className="muted small" style={{ margin: '0 0 8px', fontWeight: 600 }}>
                  上面的选项不够准确时，再补一句你的顾虑；不用把事情重新讲一遍。
                </p>
                <textarea
                  rows={2}
                  value={userNotesDraft}
                  onChange={(e) => setUserNotesDraft(e.target.value)}
                  placeholder="例如：我想保住上线，但不想替这份文档兜底…"
                  disabled={isClosed}
                />
                {!isClosed && (
                  <Btn
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      runAsset('已记下你的判断', () => setCaseUserNotes(id, userNotesDraft), false)
                    }
                  >
                    保存判断
                  </Btn>
                )}
              </section>
            )}

            {judgeText && (
              <div className="judge">
                <div className="lbl">马哥判断</div>
                <p>{judgeText}</p>
              </div>
            )}

            {hasAdvice && (
              <>
                <section className="speech-paper">
                  <div className="card-header">
                    <h2>直接这么说</h2>
                    <div className="row-actions" style={{ marginTop: 0 }}>
                      <Btn variant="primary" size="sm" onClick={primaryCopy}>
                        复制
                      </Btn>
                      {!isClosed && (
                        <Btn
                          size="sm"
                          onClick={() => {
                            setSpeechDraft(speechText);
                            setEditingSpeech((v) => !v);
                          }}
                        >
                          {editingSpeech ? '收起编辑' : '编辑'}
                        </Btn>
                      )}
                    </div>
                  </div>
                  {editingSpeech ? (
                    <>
                      <textarea
                        rows={5}
                        value={speechDraft}
                        onChange={(e) => setSpeechDraft(e.target.value)}
                        style={{ width: '100%', fontWeight: 600 }}
                      />
                      <Btn size="sm" variant="primary" onClick={saveSpeech}>
                        保存我的版本
                      </Btn>
                    </>
                  ) : (
                    <pre className="speech-text">{speechText}</pre>
                  )}
                </section>
                <div className="rewrites">
                  {REWRITE_STYLES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className="chip"
                      disabled={busy || isClosed}
                      onClick={() => doRewrite(s)}
                    >
                      {s}
                    </button>
                  ))}
                  {(c.speechHistory || []).length > 0 && (
                    <button
                      type="button"
                      className="chip"
                      onClick={() => setShowHistory((v) => !v)}
                    >
                      历史版本 ({c.speechHistory.length})
                    </button>
                  )}
                </div>
                {showHistory && (
                  <div className="panel" style={{ maxWidth: 620 }}>
                    <h2>话术历史</h2>
                    <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                      {(c.speechHistory || []).map((h, i) => (
                        <li
                          key={i}
                          style={{
                            borderBottom: '1.5px dashed var(--line)',
                            padding: '8px 0',
                            fontWeight: 600,
                            fontSize: 13,
                          }}
                        >
                          <span className="pill">v{h.version}</span> {h.speech.slice(0, 80)}
                          {h.speech.length > 80 ? '…' : ''}
                          <Btn
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={async () => {
                              try {
                                await runStage('other', async () => {
                                  const next = await restoreSpeech(id, i);
                                  setC(next);
                                  setSpeechDraft(next.advice.speech);
                                  flash('已回溯');
                                });
                              } catch {
                                /* err set */
                              }
                            }}
                          >
                            用回这版
                          </Btn>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}

            <CaseAdviceExtras
              steps={c.advice?.steps}
              branches={c.advice?.branches}
              caution={c.advice?.caution}
            />

            <div className="panel" style={{ maxWidth: 620 }} data-testid="case-idea-ref">
              <h2>方法参考 · 主意库</h2>
              <p className="muted small" style={{ fontWeight: 600 }}>
                {c.ideaId
                  ? `已挂：${ideas.find((i) => i.id === c.ideaId)?.title || c.ideaId}（仅作方法参考，不是最终结论）`
                  : '还没挂主意。可从主意库挑一条作方法参考。'}
              </p>
              {!isClosed && (
                <div className="row-actions" style={{ marginTop: 8, flexWrap: 'wrap' }} data-testid="case-idea-bind">
                  <Select
                    value={ideaPick || c.ideaId || ''}
                    onChange={(e) => setIdeaPick(e.target.value)}
                    disabled={busy}
                    aria-label="选择主意"
                  >
                    <option value="">— 选一条主意 —</option>
                    {ideas.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.title}
                      </option>
                    ))}
                  </Select>
                  <Btn
                    size="sm"
                    variant="primary"
                    disabled={busy || !(ideaPick || c.ideaId)}
                    onClick={() => bindIdea(ideaPick || c.ideaId || null)}
                  >
                    {c.ideaId ? '改绑' : '挂上'}
                  </Btn>
                  {c.ideaId && (
                    <Btn size="sm" variant="ghost" disabled={busy} onClick={() => bindIdea(null)}>
                      清除
                    </Btn>
                  )}
                </div>
              )}
            </div>

            {(askA !== null && askA !== undefined) && (
              <div className="panel" style={{ maxWidth: 620 }} data-testid="followup-stream-answer">
                <h2>追问答复{busy && dock === 'ask' ? ' · 流式中…' : ''}</h2>
                <p style={{ whiteSpace: 'pre-wrap', fontWeight: 600 }}>
                  {askA || (busy ? '…' : '')}
                </p>
              </div>
            )}

            <div style={{ height: 100 }} />
          </div>

          <aside className="workbench-side">
            <h3>马哥在侧</h3>
            <div className="side-card" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <MageAvatar mood={hasAdvice ? 'guide' : 'think'} size={56} />
              <p style={{ margin: 0, fontWeight: 600, fontSize: 13 }}>
                {hasAdvice
                  ? '话术在左边黄纸上。抄走、发出去、贴回复——同一 Case 一直活着。'
                  : isIntent
                    ? '这次最想保住什么？选项和输入框都在左边，选完我再给方案。'
                    : isNeedInput
                      ? '右边只给你看依据。待确认内容请到左边填写，填完我会同步更新这里。'
                      : '先对齐目标。拆完会出判断 + 可抄方案。'}
              </p>
            </div>

            <div className="side-section fact-evidence">
              <h3>马哥拆句 · 判断依据</h3>
              {(c.facts || []).length === 0 && (
                <div className="side-card muted">暂无事实条</div>
              )}
              {(c.facts || []).map((f, i) => (
                <div key={i} className="side-card">
                  <span className={`fact-status ${factTone(f.status)}`}>{factStatusLabel(f.status)}</span>{' '}
                  {f.text}
                  {f.status === 'missing' && !isClosed && (
                    <Btn size="sm" variant="ghost" disabled={busy} onClick={() => focusConfirmItem(i)}>
                      去左侧填写
                    </Btn>
                  )}
                </div>
              ))}
            </div>

            <div className="side-context-label">材料与来源</div>
            <CaseMaterialsSide
              materials={c.materials || []}
              isClosed={isClosed}
              busy={busy}
              extraMat={extraMat}
              setExtraMat={setExtraMat}
              speaker={matSpeaker}
              setSpeaker={setMatSpeaker}
              onAdd={addMat}
            />

            <div className="side-context-label">本事情的人物与项目</div>

            {!isClosed && (
              <section className="side-section asset-enrich-context">
                <h3>待记入画像 · 可选</h3>
                <p className="muted small" style={{ marginTop: 0 }}>
                  先预览，再决定只挂本事情，还是记进长期人物/项目画像。
                </p>
                <div className="row-actions" style={{ marginTop: 8 }}>
                  <Btn
                    size="sm"
                    variant="primary"
                    disabled={busy}
                    onClick={async () => {
                      try {
                        await runStage('asset', async () => {
                          const e = await suggestEntityEnrichment(id, provider, model);
                          setEnrich(e);
                          setEnrichOff(new Set());
                          flash('已生成建议（尚未写入）');
                        });
                      } catch {
                        /* err set */
                      }
                    }}
                  >
                    生成建议
                  </Btn>
                  {enrich && (
                    <Btn
                      size="sm"
                      variant="primary"
                      disabled={busy}
                      onClick={() => {
                        const { ready, skipped } = filterEnrichForApply(enrich, enrichOff);
                        if (
                          (ready.persons || []).length === 0 &&
                          (ready.projects || []).length === 0 &&
                          !(ready.caseUserNotes || '').trim()
                        ) {
                          flash(
                            skipped.length
                              ? `无可写入项（${skipped.join('；')}）`
                              : '请先勾选有画像/上下文的建议',
                          );
                          return;
                        }
                        const msg =
                          ready.summary ||
                          `已挂接 ${ready.persons?.length || 0} 人 · ${ready.projects?.length || 0} 项`;
                        void runAsset(msg, async () => {
                          const [next] = await applyEntityEnrichment(id, ready);
                          setEnrich(null);
                          setEnrichOff(new Set());
                          if (skipped.length) flash(`${msg}；跳过：${skipped.join('；')}`);
                          return next;
                        });
                      }}
                    >
                      采纳
                    </Btn>
                  )}
                  {enrich && (
                    <Btn size="sm" variant="ghost" onClick={() => setEnrich(null)}>
                      收起
                    </Btn>
                  )}
                </div>
                {enrich && (
                  <div className="enrich-preview">
                    <p className="muted" style={{ fontWeight: 600 }}>
                      {enrich.summary || '（无摘要）'}（未勾选不会写入）
                    </p>
                    {(enrich.persons || []).map((p, i) => (
                      <label key={`side-p-${i}`} className="enrich-item">
                        <input
                          type="checkbox"
                          checked={!enrichOff.has(`p-${i}`)}
                          onChange={(e) => {
                            const next = new Set(enrichOff);
                            if (e.target.checked) next.delete(`p-${i}`);
                            else next.add(`p-${i}`);
                            setEnrichOff(next);
                          }}
                        />
                        <span>{personEnrichPreviewLine(p)}</span>
                      </label>
                    ))}
                    {(enrich.projects || []).map((p, i) => (
                      <label key={`side-pr-${i}`} className="enrich-item">
                        <input
                          type="checkbox"
                          checked={!enrichOff.has(`pr-${i}`)}
                          onChange={(e) => {
                            const next = new Set(enrichOff);
                            if (e.target.checked) next.delete(`pr-${i}`);
                            else next.add(`pr-${i}`);
                            setEnrichOff(next);
                          }}
                        />
                        <span>{projectEnrichPreviewLine(p)}</span>
                      </label>
                    ))}
                    {(enrich.persons || []).length === 0 &&
                      (enrich.projects || []).length === 0 && (
                        <p className="muted small">未识别到人物/项目，可补材料后重试。</p>
                      )}
                  </div>
                )}
              </section>
            )}

            {(c.personCandidates || []).length > 0 && (
              <div className="side-section" data-testid="candidates-section">
                <h3>待确认人物 · {c.personCandidates.length}</h3>
                {(c.personCandidates || []).map((cand, i) => (
                  <div key={`cand-${i}`} className="side-card asset-card">
                    <div className="asset-card-main">
                      <strong>{cand.name}</strong>
                      <div className="muted small">
                        {cand.roleHint || cand.note || '从事情中识别'}
                      </div>
                    </div>
                    <Btn
                      size="sm"
                      variant="primary"
                      disabled={busy}
                      onClick={() =>
                        runAsset(`已采纳「${cand.name}」`, async () => {
                          await applyPersonCandidate(id, cand);
                          return getCase(id);
                        })
                      }
                    >
                      加入画像
                    </Btn>
                  </div>
                ))}
              </div>
            )}

            <div className="side-section">
              <h3>人物 · 本事情</h3>
              {(c.personIds || []).length === 0 && (
                <div className="side-card muted">尚未关联。下方可挂接或新建。</div>
              )}
              {(c.personIds || []).map((pid) => {
                const p = persons.find((x) => x.id === pid);
                return (
                  <div key={pid} className="side-card asset-card">
                    <button
                      type="button"
                      className="asset-card-main"
                      onClick={() =>
                        navigate({
                          name: 'peopleDetail',
                          id: pid,
                          fromCaseId: c.id,
                          fromTitle: c.title,
                        })
                      }
                    >
                      <strong>{p?.name || pid}</strong>
                      <div className="muted small">{p?.roleHint || p?.howToWork}</div>
                    </button>
                    {!isClosed && (
                      <Btn
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() =>
                          runAsset('已解绑人物', () => unlinkPersonFromCase(id, pid), false)
                        }
                      >
                        解绑
                      </Btn>
                    )}
                  </div>
                );
              })}
              {persons.length > 0 && !isClosed && (
                <Select
                  size="sm"
                  defaultValue=""
                  disabled={busy}
                  onChange={(e) => {
                    const pid = e.target.value;
                    if (!pid) return;
                    e.currentTarget.value = '';
                    runAsset('已挂人物', () => linkPersonToCase(id, pid), false);
                  }}
                >
                  <option value="">挂接已有人物…</option>
                  {persons
                    .filter((p) => !(c.personIds || []).includes(p.id))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </Select>
              )}
              {!isClosed && (
                <div className="side-card">
                  <input
                    placeholder="新建人物并挂接…"
                    value={newPersonName}
                    onChange={(e) => setNewPersonName(e.target.value)}
                    disabled={busy}
                  />
                  <Btn
                    size="sm"
                    disabled={!newPersonName.trim() || busy}
                    onClick={() =>
                      runAsset('人物已建并挂接', async () => {
                        const p = await createPersonManual(
                          newPersonName.trim(),
                          '',
                          '',
                          c.goal || '',
                          c.userNotes || '',
                        );
                        setNewPersonName('');
                        return linkPersonToCase(id, p.id);
                      })
                    }
                  >
                    新建并挂
                  </Btn>
                </div>
              )}
            </div>

            <div className="side-section">
              <h3>项目 · 本事情</h3>
              {(c.projectIds || []).length === 0 && (
                <div className="side-card muted">尚未挂项目</div>
              )}
              {(c.projectIds || []).map((pid) => {
                const p = projects.find((x) => x.id === pid);
                return (
                  <div key={pid} className="side-card asset-card">
                    <button
                      type="button"
                      className="asset-card-main"
                      onClick={() =>
                        navigate({
                          name: 'projectsDetail',
                          id: pid,
                          fromCaseId: c.id,
                          fromTitle: c.title,
                        })
                      }
                    >
                      <strong>{p?.name || pid}</strong>
                      {p?.risks?.length ? (
                        <div className="muted small">{p.risks.length} 条风险</div>
                      ) : null}
                    </button>
                    {!isClosed && (
                      <Btn
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() =>
                          runAsset('已解绑项目', () => unlinkProjectFromCase(id, pid), false)
                        }
                      >
                        解绑
                      </Btn>
                    )}
                  </div>
                );
              })}
              {projects.length > 0 && !isClosed && (
                <Select
                  size="sm"
                  defaultValue=""
                  disabled={busy}
                  onChange={(e) => {
                    const pid = e.target.value;
                    if (!pid) return;
                    e.currentTarget.value = '';
                    runAsset('已挂项目', () => linkProjectToCase(id, pid), false);
                  }}
                >
                  <option value="">挂接已有项目…</option>
                  {projects
                    .filter((p) => !(c.projectIds || []).includes(p.id))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </Select>
              )}
              {!isClosed && (
                <div className="side-card">
                  <input
                    placeholder="新建并挂项目名…"
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                    disabled={busy}
                  />
                  <Btn
                    size="sm"
                    disabled={!newProjectName.trim() || busy}
                    onClick={() =>
                      runAsset('项目已挂 · 双向关联', async () => {
                        const [next] = await ensureProjectForCase(
                          id,
                          newProjectName.trim(),
                          c.goal || null,
                        );
                        setNewProjectName('');
                        return next;
                      })
                    }
                  >
                    挂到项目
                  </Btn>
                </div>
              )}
            </div>

            <div className="side-context-label">隐私与写入范围</div>
            <h3>出域</h3>
            <div className="side-card muted">
              原始材料默认本地。调模型时仅送分析必需片段。
            </div>
          </aside>
      </div>

      {/* Dock */}
      {!isClosed && (
        <div className="fixed-dock">
          <div className="dock-inner" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div className="dock-modes" style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
              {(
                [
                  ['reply', '贴回复'],
                  ['fact', '补事实'],
                  ['ask', '追问'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={dock === k ? 'chip active' : 'chip'}
                  onClick={() => setDock(k)}
                >
                  {label}
                </button>
              ))}
              {c.status === 'need_action' && hasAdvice && (
                <Btn variant="primary" size="sm" disabled={busy} onClick={sent}>
                  我已标记发出
                </Btn>
              )}
              {c.status === 'need_action' && hasAdvice && (
                <Btn size="sm" variant="primary" onClick={primaryCopy}>
                  复制话术
                </Btn>
              )}
            </div>
            {dock === 'reply' && (
              <div className="reply-bar">
                <input
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder={
                    c.status === 'waiting'
                      ? '粘贴对方回复…'
                      : '对方若已回，贴在这里（同一 Case 更新）'
                  }
                />
                <Btn disabled={busy || !reply.trim()} onClick={submitReply}>
                  更新建议
                </Btn>
              </div>
            )}
            {dock === 'fact' && (
              <div className="reply-bar">
                <input
                  value={factDraft}
                  onChange={(e) => setFactDraft(e.target.value)}
                  placeholder="补一句关键事实…"
                />
                <Btn disabled={busy || !factDraft.trim()} onClick={addFact}>
                  补上并重算
                </Btn>
              </div>
            )}
            {dock === 'ask' && (
              <div className="reply-bar" data-testid="followup-stream-dock">
                <input
                  value={askQ}
                  onChange={(e) => setAskQ(e.target.value)}
                  placeholder="基于这件事流式追问马哥…"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && askQ.trim() && !busy) {
                      e.preventDefault();
                      void ask();
                    }
                  }}
                />
                <Btn disabled={busy || !askQ.trim()} onClick={ask}>
                  {busy ? '回答中…' : '问'}
                </Btn>
              </div>
            )}
          </div>
        </div>
      )}

      {isClosed && c.status === 'resolved' && (
        <div className="fixed-dock">
          <div className="dock-inner">
            <Btn variant="primary" onClick={() => setShareOpen(true)}>
              生成分享卡
            </Btn>
            <Btn onClick={() => navigate({ name: 'today' })}>回今天</Btn>
          </div>
        </div>
      )}

      {shareOpen && (
        <ShareModal
          caseId={id}
          provider={provider}
          model={model}
          onClose={() => setShareOpen(false)}
        />
      )}
      {resolveOpen && (
        <ResolveModal
          caseObj={c}
          onDone={(next) => setC(next)}
          onClose={() => {
            setResolveOpen(false);
            navigate({ name: 'today' });
          }}
          onShare={() => {
            setResolveOpen(false);
            setShareOpen(true);
          }}
        />
      )}
    </div>
  );
}
