import { useEffect, useState } from 'react';
import { getWorld, saveWorld, type WorldProfile } from '../lib/ipc';
import type { Route } from '../lib/types';
import { MageBubble } from '../components/MageAvatar';
import { Btn } from '../components/ui';
import { ConfirmDialog } from '../components/ConfirmDialog';

const WHO_OPTS = ['研发/技术', '产品/设计', '运营/市场', '管理/老板', '其他打工人'];
const WHERE_OPTS = ['大厂业务线', '创业公司', '传统企业', '外包/乙方', '自由职业'];
const WITH_OPTS = ['直属老板', '跨部门同事', '客户', '下属', '平级搭档'];

/** 战场：生存环境三问（主目录入口） */
export function BattlefieldPage({
  navigate,
  onWorldChange,
}: {
  navigate?: (r: Route) => void;
  onWorldChange?: (w: WorldProfile) => void;
}) {
  const [world, setWorld] = useState<WorldProfile | null>(null);
  const [who, setWho] = useState('');
  const [where, setWhere] = useState('');
  const [withList, setWithList] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const load = async () => {
    try {
      const w = await getWorld();
      setWorld(w);
      setWho(w.who || '');
      setWhere(w.where || '');
      setWithList(w.with || []);
    } catch (e) {
      setErr(String(e));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const toggleWith = (x: string) => {
    setWithList((prev) =>
      prev.includes(x) ? prev.filter((i) => i !== x) : [...prev, x],
    );
  };

  const save = async () => {
    setBusy(true);
    setErr(null);
    setStatus(null);
    try {
      const w = await saveWorld({
        who,
        where,
        with: withList,
        skipped: false,
        completed: !!(who && where),
        updatedAt: new Date().toISOString(),
        tone: world?.tone || '',
      });
      setWorld(w);
      onWorldChange?.(w);
      setStatus(w.completed ? '战场已更新 ✓' : '已保存（补全「我是谁 / 在哪」更准）');
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    setErr(null);
    try {
      const w = await saveWorld({
        who: '',
        where: '',
        with: [],
        skipped: false,
        completed: false,
        updatedAt: new Date().toISOString(),
        tone: world?.tone || '',
      });
      setWorld(w);
      setWho('');
      setWhere('');
      setWithList([]);
      onWorldChange?.(w);
      setConfirmReset(false);
      setStatus('已清空。下次可从欢迎引导重走，或在此直接填。');
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const incomplete = world && !world.completed && !world.skipped;

  return (
    <div className="page battlefield-page" data-testid="battlefield-page">
      <ConfirmDialog
        open={confirmReset}
        title="清空战场设置？"
        body="三问会清空。拆局仍可用，但战场上下文会变薄。"
        busy={busy}
        confirmLabel="确认清空"
        onCancel={() => setConfirmReset(false)}
        onConfirm={reset}
      />

      <header className="page-header">
        <div>
          <h1>战场</h1>
          <p className="sub">你是谁、在哪混、常跟谁打交道——拆局时会用到</p>
        </div>
        {navigate && (
          <Btn size="sm" variant="ghost" onClick={() => navigate({ name: 'today' })}>
            ← 今天
          </Btn>
        )}
      </header>

      <MageBubble mood={incomplete ? 'guide' : 'idle'}>
        {incomplete
          ? '战场还没填全。补上后，我说话会更贴你的处境。'
          : world?.skipped
            ? '你跳过了欢迎引导。随时在这里补战场，不补也能拆局。'
            : '战场已就绪。换岗或换团队时改一下就行。'}
      </MageBubble>

      {status && <div className="banner">✓ {status}</div>}
      {err && <div className="error">{err}</div>}

      <section className="panel panel-primary" data-testid="battlefield-form">
        <h2>我是谁？</h2>
        <p className="muted small" style={{ fontWeight: 600, marginTop: -4 }}>
          选最贴近的，不是简历。
        </p>
        <div className="opt-grid">
          {WHO_OPTS.map((o) => (
            <button
              key={o}
              type="button"
              className={who === o ? 'opt on' : 'opt'}
              onClick={() => setWho(o)}
            >
              {o}
            </button>
          ))}
        </div>

        <h2 style={{ marginTop: 18 }}>在哪混？</h2>
        <div className="opt-grid">
          {WHERE_OPTS.map((o) => (
            <button
              key={o}
              type="button"
              className={where === o ? 'opt on' : 'opt'}
              onClick={() => setWhere(o)}
            >
              {o}
            </button>
          ))}
        </div>

        <h2 style={{ marginTop: 18 }}>常跟谁打交道？</h2>
        <p className="muted small" style={{ fontWeight: 600, marginTop: -4 }}>
          可多选。
        </p>
        <div className="opt-grid">
          {WITH_OPTS.map((o) => (
            <button
              key={o}
              type="button"
              className={withList.includes(o) ? 'opt on' : 'opt'}
              onClick={() => toggleWith(o)}
            >
              {o}
            </button>
          ))}
        </div>

        <div className="row-actions" style={{ marginTop: 16 }}>
          <Btn variant="primary" disabled={busy} onClick={save}>
            {busy ? '…' : '保存战场'}
          </Btn>
          <Btn variant="ghost" disabled={busy} onClick={() => setConfirmReset(true)}>
            清空重设
          </Btn>
        </div>
      </section>
    </div>
  );
}
