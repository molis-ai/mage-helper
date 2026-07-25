import { useEffect, useMemo, useRef, useState } from 'react';
import {
  listCases,
  listIdeas,
  listPersons,
  listProjects,
} from '../lib/ipc';
import {
  filterCommandHits,
  hitKindLabel,
  type CommandHit,
  type SearchCatalog,
} from '../lib/commandSearch';
import type { Route } from '../lib/types';

export function CommandPalette({
  open,
  onClose,
  navigate,
}: {
  open: boolean;
  onClose: () => void;
  navigate: (r: Route) => void;
}) {
  const [q, setQ] = useState('');
  const [catalog, setCatalog] = useState<SearchCatalog>({
    cases: [],
    persons: [],
    projects: [],
    ideas: [],
  });
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setActive(0);
    setLoading(true);
    (async () => {
      try {
        const [cases, persons, projects, ideas] = await Promise.all([
          listCases().catch(() => []),
          listPersons().catch(() => []),
          listProjects().catch(() => []),
          listIdeas().catch(() => []),
        ]);
        setCatalog({
          cases: cases.map((c) => ({
            id: c.id,
            title: c.title,
            goal: c.goal,
            status: c.status,
          })),
          persons: persons.map((p) => ({
            id: p.id,
            name: p.name,
            roleHint: p.roleHint,
          })),
          projects: projects.map((p) => ({
            id: p.id,
            name: p.name,
            goalOneLiner: p.goalOneLiner,
          })),
          ideas: ideas.map((i) => ({
            id: i.id,
            title: i.title,
            body: i.body,
            scene: i.scene,
          })),
        });
      } finally {
        setLoading(false);
        setTimeout(() => inputRef.current?.focus(), 0);
      }
    })();
  }, [open]);

  const hits = useMemo(() => filterCommandHits(q, catalog), [q, catalog]);

  useEffect(() => {
    setActive(0);
  }, [q, hits.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((i) => Math.min(i + 1, Math.max(hits.length - 1, 0)));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((i) => Math.max(i - 1, 0));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const hit = hits[active];
        if (hit) go(hit);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, hits, active, onClose]);

  const go = (hit: CommandHit) => {
    onClose();
    switch (hit.kind) {
      case 'action':
        if (hit.id === 'action:rescue') navigate({ name: 'rescue' });
        else if (hit.id === 'action:today') navigate({ name: 'today' });
        else if (hit.id === 'action:calendar')
          navigate({ name: 'cases', tab: 'calendar' });
        else if (hit.id === 'action:cases') navigate({ name: 'cases', tab: 'list' });
        else if (hit.id === 'action:people') navigate({ name: 'people' });
        else if (hit.id === 'action:projects') navigate({ name: 'projects' });
        else if (hit.id === 'action:battlefield') navigate({ name: 'battlefield' });
        else if (hit.id === 'action:ideas') navigate({ name: 'ideas' });
        else if (hit.id === 'action:settings' || hit.id === 'action:settingsModels')
          navigate({ name: 'settingsModels' });
        else if (hit.id === 'action:settingsIm') navigate({ name: 'settingsIm' });
        else if (hit.id === 'action:settingsCalendar' || hit.id === 'action:settingsMore')
          navigate({ name: 'settingsCalendar' });
        else if (hit.id === 'action:settingsPrivacy') navigate({ name: 'settingsPrivacy' });
        else if (hit.id === 'action:settingsBackup') navigate({ name: 'settingsBackup' });
        else if (hit.id === 'action:settingsDesktop') navigate({ name: 'settingsDesktop' });
        else if (hit.id === 'action:settingsEgress') navigate({ name: 'settingsEgress' });
        else if (hit.id === 'action:idealMage') navigate({ name: 'idealMage' });
        break;
      case 'case':
        navigate({ name: 'case', id: hit.id });
        break;
      case 'person':
        navigate({ name: 'peopleDetail', id: hit.id });
        break;
      case 'project':
        navigate({ name: 'projectsDetail', id: hit.id });
        break;
      case 'idea':
        navigate({ name: 'ideasDetail', id: hit.id });
        break;
    }
  };

  if (!open) return null;

  return (
    <div
      className="cmdk-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="命令与搜索"
      data-testid="command-palette"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cmdk-panel">
        <div className="cmdk-head">
          <input
            ref={inputRef}
            className="cmdk-input"
            placeholder="搜事情 / 人物 / 项目 / 主意，或跳转…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="命令搜索"
          />
          <button type="button" className="btn ghost sm" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="cmdk-hint muted small">
          ⌘K / Ctrl+K 打开 · ↑↓ 选择 · Enter 前往 · ⌘N 救个急
        </div>
        <ul className="cmdk-list" role="listbox">
          {loading && <li className="cmdk-empty muted">加载目录…</li>}
          {!loading && hits.length === 0 && (
            <li className="cmdk-empty muted">没搜到。试试「救个急」或人名。</li>
          )}
          {hits.map((hit, i) => (
            <li key={`${hit.kind}:${hit.id}`}>
              <button
                type="button"
                role="option"
                aria-selected={i === active}
                className={i === active ? 'cmdk-item active' : 'cmdk-item'}
                onMouseEnter={() => setActive(i)}
                onClick={() => go(hit)}
              >
                <span className="cmdk-kind">{hitKindLabel(hit.kind)}</span>
                <span className="cmdk-title">{hit.title}</span>
                {hit.subtitle && <span className="cmdk-sub muted">{hit.subtitle}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
