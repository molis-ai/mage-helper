import { useEffect, useRef, useState } from 'react';
import {
  abandonCase,
  addCaseMaterial,
  analyzeCase,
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
  markCaseSent,
  setCaseUserNotes,
  suggestEntityEnrichment,
  restoreSpeech,
  reviseCaseWithReply,
  rewriteSpeech,
  setCaseGoal,
  setCaseIdeaRef,
  listIdeas,
  updateCaseFacts,
  updateCaseMaterials,
  type Person,
  type Project,
  type Idea,
} from '../lib/ipc';
import type { Case, EntityEnrichment, Fact, Material, Route } from '../lib/types';
import { busyStageLabel, type WorkbenchStage } from '../lib/busyStage';
import { judgeForUi, speechForUi } from '../lib/adviceUi';
import { shouldAutoGenerateAdvice } from '../lib/caseStatus';
import { filterEnrichForApply } from '../lib/enrichUi';
import { pipelineNoteForUi, pipelineNoteIsLocalFallback } from '../lib/pipelineNoteUi';
import { MageAvatar } from '../components/MageAvatar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ShareModal } from '../components/ShareModal';
import { ResolveModal } from '../components/ResolveModal';
import { Btn, Select, StatusLabel, Toast } from '../components/ui';
import { CaseAdviceExtras } from './case/CaseAdviceExtras';
import { CaseAlignPath, type TalkTurn } from './case/CaseAlignPath';
import { CaseAssetDrawer } from './case/CaseAssetDrawer';
import { DEFAULT_INTENT_OPTIONS } from './case/CaseConfirmPanel';
import { CaseDock } from './case/CaseDock';
import { CaseEvidenceSide } from './case/CaseEvidenceSide';
import { speakerParsedTag, type SpeakerRole } from '../lib/speakerLabel';
import {
  buildAlignPath,
  firstOpenAlignIndex,
  requiredAlignRemaining,
  resolveWorkbenchChapter,
  type WorkbenchChapter,
} from '../lib/workbenchChapter';

const REWRITE_STYLES = ['更短', '更硬', '更软', '更口语', '别提联调'];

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
  materialBump?: number;
}) {
  const [c, setC] = useState<Case | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [stage, setStage] = useState<WorkbenchStage>('idle');
  const busy = stage !== 'idle';
  const busyRef = useRef(false);
  const runStage = async (s: WorkbenchStage, fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setErr(null);
    setStage(s);
    try {
      await fn();
    } catch (e) {
      setErr(String(e));
      throw e;
    } finally {
      busyRef.current = false;
      setStage('idle');
    }
  };
  const [banner, setBanner] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [shareOpen, setShareOpen] = useState(false);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [editingSpeech, setEditingSpeech] = useState(false);
  const [speechDraft, setSpeechDraft] = useState('');
  const [askQ, setAskQ] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [extraMat, setExtraMat] = useState('');
  const [matSpeaker, setMatSpeaker] = useState<SpeakerRole | ''>('');
  const [persons, setPersons] = useState<Person[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [ideaPick, setIdeaPick] = useState('');
  const [newProjectName, setNewProjectName] = useState('');
  const [userNotesDraft, setUserNotesDraft] = useState('');
  const [goalDraft, setGoalDraft] = useState('');
  const [factDraft, setFactDraft] = useState('');
  const [enrich, setEnrich] = useState<EntityEnrichment | null>(null);
  const [enrichOff, setEnrichOff] = useState<Set<string>>(new Set());
  const [newPersonName, setNewPersonName] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmAbandonOpen, setConfirmAbandonOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [alignJump, setAlignJump] = useState<number | null>(null);
  const [talk, setTalk] = useState<TalkTurn[]>([]);
  const [chapterOverride, setChapterOverride] = useState<WorkbenchChapter | null>(null);

  const flashTimer = useRef<number | null>(null);
  const flash = (msg: string) => {
    setToast(msg);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setToast(null), 1600);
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
      /* optional */
    }
  };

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

  const load = async (cancelled: () => boolean) => {
    busyRef.current = true;
    setStage('loading');
    setErr(null);
    try {
      const caseObj = await getCase(id);
      if (cancelled()) return;
      setC(caseObj);
      setGoalDraft(caseObj.goal || '');
      setSpeechDraft(caseObj.advice?.speech || '');
      setUserNotesDraft(caseObj.userNotes || '');
      if (shouldAutoGenerateAdvice(caseObj) && !(caseObj.advice?.speech || '').trim()) {
        setStage('advice');
        try {
          const next = await generateAdvice(id, caseObj.goal, provider, model);
          if (cancelled()) return;
          setC(next);
          setSpeechDraft(next.advice?.speech || '');
        } catch (e) {
          if (!cancelled()) setErr(String(e));
        }
      }
      if (!cancelled()) await refreshAssets();
    } catch (e) {
      if (!cancelled()) setErr(String(e));
    } finally {
      if (!cancelled()) {
        busyRef.current = false;
        setStage('idle');
      }
    }
  };

  const loadGen = useRef(0);
  useEffect(() => {
    const gen = ++loadGen.current;
    void load(() => loadGen.current !== gen);
    return () => {
      loadGen.current += 1;
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (!materialBump) return;
    getCase(id)
      .then((caseObj) => {
        setC(caseObj);
        flash('材料已从拖放/粘贴加入');
      })
      .catch((e) => setErr(String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [materialBump]);

  useEffect(() => {
    const close = () => setMoreOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);

  const chapter = c ? resolveWorkbenchChapter(c, chapterOverride) : 'align';
  const alignSteps = c ? buildAlignPath(c) : [];
  const openIdx = c ? firstOpenAlignIndex(c, alignSteps) : 0;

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

  const alignIndex = Math.min(alignJump ?? openIdx, alignSteps.length - 1);
  const currentAlign = alignSteps[alignIndex];
  const remaining = requiredAlignRemaining(c);
  const speechText = speechForUi(c.advice);
  const judgeText = judgeForUi(c.advice);
  const hasAdvice = Boolean(speechText);
  const isClosed = c.status === 'resolved' || c.status === 'abandoned';
  const intentOptions = c.intentOptions?.length ? c.intentOptions : DEFAULT_INTENT_OPTIONS;

  const pickIntent = async (goal: string) => {
    if (!goal.trim()) return;
    try {
      await runStage('confirm', async () => {
        const saved = await setCaseGoal(id, goal);
        setGoalDraft(goal);
        setC(saved);
        setAlignJump(null);
        const stillMissing = (saved.facts || []).some((f) => f.status === 'missing');
        setChapterOverride(stillMissing ? null : 'align');
        setTalk((t) => [
          ...t,
          { who: 'me', text: goal },
          { who: 'mage', text: stillMissing ? `记下「${goal}」。下一问在左边。` : `记下「${goal}」。` },
        ]);
        flash(
          (saved.facts || []).some((f) => f.status === 'missing')
            ? '目标已记下，下一问在左边'
            : '目标已记下',
        );
      });
    } catch {
      /* */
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
      setFactDraft('');
      setAlignJump(null);
      const stillMissing = (next.facts || []).some((f) => f.status === 'missing');
      setChapterOverride(stillMissing ? null : 'align');
      setTalk((t) => [
        ...t,
        { who: 'me', text: normalized },
        { who: 'mage', text: stillMissing ? '这条算已确认。下一问。' : '这条算已确认。还有要补的吗？没有就出话术。' },
      ]);
      flash(next.status === 'need_action' ? '这项已确认' : '这项已确认');
    } catch (e) {
      setErr(String(e));
    } finally {
      setStage('idle');
    }
  };

  const generateFromConfirmation = async () => {
    if (remaining > 0 || !(c.goal || goalDraft).trim()) return;
    try {
      await runStage('advice', async () => {
        if (userNotesDraft.trim() && userNotesDraft !== c.userNotes) {
          await setCaseUserNotes(id, userNotesDraft);
        }
        const next = await generateAdvice(id, c.goal || goalDraft, provider, model);
        setC(next);
        setSpeechDraft(next.advice?.speech || '');
        if (!(next.advice?.speech || '').trim()) {
          setChapterOverride('align');
          setErr('话术没出来。再点一次出话术，或回去补一句。');
          return;
        }
        setChapterOverride(null);
        flash('话术草稿好了，先改到你敢发');
      });
    } catch {
      /* */
    }
  };

  const copySpeech = async () => {
    const text = speechForUi(c.advice);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      flash('已复制。还没发给对方，还能再改。');
    } catch {
      setErr('复制失败');
    }
  };

  const saveSpeech = async () => {
    try {
      await runStage('other', async () => {
        const next = await editCaseSpeech(id, speechDraft);
        setC(next);
        setEditingSpeech(false);
        flash('话术已改');
      });
    } catch {
      /* */
    }
  };

  const doRewrite = async (style: string) => {
    try {
      await runStage('rewrite', async () => {
        const next = await rewriteSpeech(id, style, provider, model);
        setC(next);
        setSpeechDraft(next.advice?.speech || '');
        setTalk((t) => [
          ...t,
          { who: 'me', text: style },
          { who: 'mage', text: `已按「${style}」改黄纸。` },
        ]);
        flash(`${style} · 完成`);
      });
    } catch {
      /* */
    }
  };

  const sent = async () => {
    if (!speechForUi(c.advice).trim()) {
      setErr('还没有可发的话术，先改到你敢发。');
      return;
    }
    try {
      await runStage('other', async () => {
        setC(await markCaseSent(id));
        setBanner('已发出。等他回；有回复贴在底栏。');
        setChapterOverride(null);
        flash('已标记发出');
      });
    } catch {
      /* */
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
        setChapterOverride(null);
        flash('已更新 v' + next.version);
      });
    } catch {
      /* */
    }
  };

  const onTalk = async () => {
    const q = askQ.trim();
    if (!q || busyRef.current) return;
    setAskQ('');
    if (chapter === 'align') {
      const step = currentAlign;
      if (step?.kind === 'goal') {
        await pickIntent(q);
        return;
      }
      if (step?.kind === 'fact' && step.index != null) {
        await confirmFactAnswer(step.index, q);
        return;
      }
      setUserNotesDraft(q);
      try {
        await runStage('confirm', async () => {
          const next = await setCaseUserNotes(id, q);
          setC(next);
          setTalk((t) => [
            ...t,
            { who: 'me', text: q },
            { who: 'mage', text: '补进这版方案里。可以出话术了。' },
          ]);
          flash('已记下');
        });
      } catch {
        /* */
      }
      return;
    }
    await doRewrite(q);
  };

  const reanalyze = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setErr(null);
    setStage('analyze');
    setAlignJump(null);
    setTalk([]);
    try {
      let next = await analyzeCase(id, provider, model);
      if (shouldAutoGenerateAdvice(next)) {
        setStage('advice');
        next = await generateAdvice(id, next.goal || null, provider, model);
      }
      setC(next);
      setSpeechDraft(next.advice?.speech || '');
      setChapterOverride(null);
      flash('已重拆');
    } catch (e) {
      setErr(String(e));
    } finally {
      busyRef.current = false;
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
        flash('材料已补');
      });
    } catch {
      /* */
    }
  };

  const saveFacts = async (facts: Fact[]) => {
    try {
      await runStage('confirm', async () => {
        const next = await updateCaseFacts(id, facts);
        setC(next);
        setAlignJump(null);
        const wasBlocking = (c.facts || []).some((f) => f.status === 'missing');
        const stillMissing = (next.facts || []).some((f) => f.status === 'missing');
        if (stillMissing) setChapterOverride(null);
        else if (wasBlocking) setChapterOverride('align');
        flash('依据已更新');
      });
    } catch {
      /* */
    }
  };

  const saveMaterials = async (materials: Material[]) => {
    try {
      await runStage('material', async () => {
        const next = await updateCaseMaterials(id, materials);
        setC(next);
        flash('材料已更新');
      });
    } catch {
      /* */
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
      /* */
    }
  };

  const doAbandonConfirm = async () => {
    try {
      await runStage('other', async () => {
        await abandonCase(id);
        setConfirmAbandonOpen(false);
        flash('已搁置');
        navigate({ name: 'cases' });
      });
    } catch {
      /* */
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

  const mageLine =
    chapter === 'align'
      ? '左边走对齐路径。右边证据可直接改、补，不必每句问我。'
      : chapter === 'act'
        ? '黄纸还是草稿。底栏跟我改，满意了再复制发出去。'
        : chapter === 'follow'
          ? '已经发出去了。他把话丢回来，贴在底栏。'
          : '这件收口了。';

  const talkPlaceholder =
    chapter === 'align'
      ? currentAlign?.kind === 'goal'
        ? '选项都不贴？直接说你想保住什么…'
        : currentAlign?.kind === 'fact'
          ? '用你的话回答这一项…'
          : '底线、称呼、今晚不能写的…'
      : '跟马哥改这句：更短、别提联调、换称呼…';

  const currentFact =
    currentAlign?.kind === 'fact' && currentAlign.index != null
      ? c.facts[currentAlign.index]
      : null;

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
        <div className="workbench-main" style={{ paddingTop: 0 }}>
          <header className="wb-head">
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => navigate({ name: 'today' })}
            >
              ← 今天
            </button>
            <h1>{c.title || '事情工作台'}</h1>
            <StatusLabel status={c.status} />
            <span className="pill">v{c.version}</span>
            {chapter === 'closed' ? (
              <span className="pill">已收口</span>
            ) : (
              <div className="chapters" data-testid="chapter-bar">
                {(['align', 'act', 'follow'] as const).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    className={
                      chapter === ch
                        ? 'on'
                        : chapter === 'follow' && ch !== 'follow'
                          ? 'done'
                          : chapter === 'act' && ch === 'align'
                            ? 'done'
                            : ''
                    }
                    disabled={
                      (ch === 'act' && !hasAdvice) ||
                      (ch === 'follow' && c.status !== 'waiting' && chapter !== 'follow')
                    }
                    onClick={() => {
                      setChapterOverride(ch);
                      if (ch === 'align') setAlignJump(null);
                    }}
                  >
                    {ch === 'align' ? '对齐' : ch === 'act' ? '可抄' : '跟进'}
                  </button>
                ))}
              </div>
            )}
            <div className={`more ${moreOpen ? 'open' : ''}`}>
              <button
                type="button"
                className="btn ghost sm"
                onClick={(e) => {
                  e.stopPropagation();
                  setMoreOpen((v) => !v);
                }}
              >
                更多
              </button>
              <div className="more-menu" onClick={(e) => e.stopPropagation()}>
                <button type="button" disabled={busy} onClick={() => { setMoreOpen(false); void reanalyze(); }}>
                  重拆局
                </button>
                <button type="button" onClick={() => { setMoreOpen(false); setResolveOpen(true); }}>
                  结束沉淀
                </button>
                <button type="button" onClick={() => { setMoreOpen(false); setConfirmAbandonOpen(true); }}>
                  搁置
                </button>
                <button type="button" onClick={() => { setMoreOpen(false); setShareOpen(true); }}>
                  分享卡
                </button>
                <button type="button" onClick={() => { setMoreOpen(false); setConfirmDeleteOpen(true); }}>
                  删除
                </button>
              </div>
            </div>
          </header>

          <div style={{ padding: '16px 20px 24px' }}>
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

            {chapter === 'align' && (
              <CaseAlignPath
                steps={alignSteps}
                index={alignIndex}
                openIndex={openIdx}
                onJump={setAlignJump}
                caseGoal={c.goal || ''}
                goalDraft={goalDraft}
                setGoalDraft={setGoalDraft}
                intentOptions={intentOptions}
                onPickGoal={(v) => void pickIntent(v)}
                currentFact={currentFact}
                factDraft={factDraft}
                setFactDraft={setFactDraft}
                onConfirmFact={(v) => {
                  if (currentAlign?.index != null) void confirmFactAnswer(currentAlign.index, v);
                }}
                userNotesDraft={userNotesDraft}
                setUserNotesDraft={setUserNotesDraft}
                onSaveNote={() =>
                  void runAsset('已记下', () => setCaseUserNotes(id, userNotesDraft), false)
                }
                onGenerateAdvice={() => void generateFromConfirmation()}
                talk={talk}
                busy={busy}
                requiredRemaining={remaining}
              />
            )}

            {(chapter === 'act' || chapter === 'follow') && (
              <>
                {chapter === 'follow' && (
                  <div className="banner wait">
                    已标记发出。下一件：他把话丢回来，贴在底栏。
                  </div>
                )}
                <p className="goal-line">
                  目标：<b>{c.goal || '（未设）'}</b>
                  {c.userNotes ? ` · 补了：${c.userNotes}` : ''}
                  {!isClosed && (
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() => {
                        setChapterOverride('align');
                        setAlignJump(0);
                      }}
                      title="回到「保住什么」"
                    >
                      改对齐
                    </button>
                  )}
                </p>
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
                        <h2>{chapter === 'follow' ? '已发出' : '草稿 · 先改到你敢发'}</h2>
                        <div className="row-actions" style={{ marginTop: 0 }}>
                          <Btn variant="primary" size="sm" onClick={() => void copySpeech()}>
                            复制这句
                          </Btn>
                          {chapter === 'act' && (
                            <Btn
                              size="sm"
                              onClick={() => {
                                setSpeechDraft(speechText);
                                setEditingSpeech((v) => !v);
                              }}
                            >
                              {editingSpeech ? '收起编辑' : '自己改'}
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
                          <Btn size="sm" variant="primary" onClick={() => void saveSpeech()}>
                            保存我的版本
                          </Btn>
                        </>
                      ) : (
                        <pre className="speech-text">{speechText}</pre>
                      )}
                    </section>
                    {chapter === 'act' && (
                      <div className="rewrites">
                        {REWRITE_STYLES.map((s) => (
                          <button
                            key={s}
                            type="button"
                            className="chip"
                            disabled={busy}
                            onClick={() => void doRewrite(s)}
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
                    )}
                    {showHistory && (
                      <div className="panel" style={{ maxWidth: 620 }}>
                        <h2>话术历史</h2>
                        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                          {(c.speechHistory || []).map((h, i) => (
                            <li key={i} style={{ borderBottom: '1.5px dashed var(--line)', padding: '8px 0' }}>
                              <span className="pill">v{h.version}</span> {h.speech.slice(0, 80)}
                              {h.speech.length > 80 ? '…' : ''}
                              <Btn
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() =>
                                  void runStage('other', async () => {
                                    const next = await restoreSpeech(id, i);
                                    setC(next);
                                    setSpeechDraft(next.advice.speech);
                                    flash('已回溯');
                                  })
                                }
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
                {talk.length > 0 && (
                  <div className="talk-thread" data-testid="followup-stream-answer">
                    {talk.map((t, i) => (
                      <div key={i} className={`talk-turn ${t.who}`}>
                        {t.who === 'mage' && <MageAvatar mood="idle" size={28} className="sm" />}
                        <div className="talk-said">{t.text}</div>
                      </div>
                    ))}
                  </div>
                )}
                {chapter === 'act' && (
                  <>
                    <CaseAdviceExtras
                      steps={c.advice?.steps}
                      branches={c.advice?.branches}
                      caution={c.advice?.caution}
                    />
                    <div className="caution" style={{ maxWidth: 620 }}>
                      这句还在你这边。发出去之后，底栏才会变成「贴他的回复」。
                    </div>
                    <div style={{ marginTop: 16 }}>
                      <Btn variant="primary" disabled={busy} onClick={() => void sent()}>
                        改好了，我发出去了
                      </Btn>
                    </div>
                  </>
                )}
                {chapter === 'follow' && (
                  <div style={{ marginTop: 16 }}>
                    <Btn onClick={() => setResolveOpen(true)}>这件事结束了</Btn>
                  </div>
                )}
              </>
            )}

            {chapter === 'closed' && (
              <>
                <p className="goal-line">
                  已结束 · {c.resolveAnswers?.outcome || (c.status === 'abandoned' ? '已搁置' : '已收口')}
                </p>
                {c.goal && (
                  <p className="goal-line">
                    当时目标：<b>{c.goal}</b>
                  </p>
                )}
                {hasAdvice && (
                  <section className="speech-paper">
                    <div className="card-header">
                      <h2>当时发出去的</h2>
                    </div>
                    <pre className="speech-text">{speechText}</pre>
                  </section>
                )}
                {c.status === 'resolved' && (
                  <div style={{ marginTop: 16 }}>
                    <Btn variant="primary" onClick={() => setShareOpen(true)}>
                      生成分享卡
                    </Btn>
                  </div>
                )}
              </>
            )}

            {chapter === 'act' && (
              <div className="panel" style={{ maxWidth: 620, marginTop: 20 }} data-testid="case-idea-ref">
                <h2>方法参考</h2>
                <p className="muted small" style={{ fontWeight: 600 }}>
                  {c.ideaId
                    ? `已挂：${ideas.find((i) => i.id === c.ideaId)?.title || c.ideaId}`
                    : '可从主意库挑一条作方法参考。'}
                </p>
                <div className="row-actions" style={{ marginTop: 8 }}>
                  <Select
                    value={ideaPick || c.ideaId || ''}
                    onChange={(e) => setIdeaPick(e.target.value)}
                    disabled={busy}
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
                    disabled={busy || !(ideaPick || c.ideaId)}
                    onClick={() => void bindIdea(ideaPick || c.ideaId || null)}
                  >
                    {c.ideaId ? '改绑' : '挂上'}
                  </Btn>
                </div>
              </div>
            )}
          {chapter !== 'align' && (
            <CaseAssetDrawer
              c={c}
              persons={persons}
              projects={projects}
              busy={busy}
              newPersonName={newPersonName}
              setNewPersonName={setNewPersonName}
              newProjectName={newProjectName}
              setNewProjectName={setNewProjectName}
              enrich={enrich}
              enrichOff={enrichOff}
              setEnrichOff={setEnrichOff}
              onLinkPerson={(pid) =>
                void runAsset('已挂人物', () => linkPersonToCase(id, pid), false)
              }
              onCreatePerson={() =>
                void runAsset('人物已建并挂接', async () => {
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
              onEnsureProject={() =>
                void runAsset('项目已挂', async () => {
                  const [next] = await ensureProjectForCase(
                    id,
                    newProjectName.trim(),
                    c.goal || null,
                  );
                  setNewProjectName('');
                  return next;
                })
              }
              onSuggest={() =>
                void runStage('asset', async () => {
                  setEnrich(await suggestEntityEnrichment(id, provider, model));
                })
              }
              onApplyEnrich={() => {
                if (!enrich) return;
                const { ready } = filterEnrichForApply(enrich, enrichOff);
                void runAsset('已采纳', async () => {
                  const [next] = await applyEntityEnrichment(id, ready);
                  setEnrich(null);
                  return next;
                });
              }}
              onApplyCandidate={(cand) =>
                void runAsset(`已采纳「${cand.name}」`, async () => {
                  await applyPersonCandidate(id, cand);
                  return getCase(id);
                })
              }
            />
          )}



          </div>
        </div>

        <CaseEvidenceSide
          facts={c.facts || []}
          materials={c.materials || []}
          chapter={chapter}
          mageLine={mageLine}
          busy={busy}
          isClosed={isClosed}
          extraMat={extraMat}
          setExtraMat={setExtraMat}
          speaker={matSpeaker}
          setSpeaker={setMatSpeaker}
          onAddMaterial={() => void addMat()}
          onSaveFacts={(facts) => void saveFacts(facts)}
          onSaveMaterials={(mats) => void saveMaterials(mats)}
        />
      </div>

      <CaseDock
        chapter={c.status === 'waiting' && chapter !== 'align' ? 'follow' : chapter}
        status={c.status}
        busy={busy}
        talk={askQ}
        setTalk={setAskQ}
        onTalk={() => void onTalk()}
        talkPlaceholder={talkPlaceholder}
        talkLabel={chapter === 'align' ? '跟马哥说' : '跟马哥改'}
        reply={reply}
        setReply={setReply}
        onSubmitReply={() => void submitReply()}
        onShare={() => setShareOpen(true)}
        onToday={() => navigate({ name: 'today' })}
      />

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
