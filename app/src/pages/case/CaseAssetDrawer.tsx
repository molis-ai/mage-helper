import type { Case, EntityEnrichment } from '../../lib/types';
import type { Person, Project } from '../../lib/ipc';
import { Btn, Select } from '../../components/ui';
import { personEnrichPreviewLine, projectEnrichPreviewLine } from '../../lib/enrichUi';

export function CaseAssetDrawer({
  c,
  persons,
  projects,
  busy,
  newPersonName,
  setNewPersonName,
  newProjectName,
  setNewProjectName,
  enrich,
  enrichOff,
  setEnrichOff,
  onLinkPerson,
  onCreatePerson,
  onEnsureProject,
  onSuggest,
  onApplyEnrich,
  onApplyCandidate,
}: {
  c: Case;
  persons: Person[];
  projects: Project[];
  busy: boolean;
  newPersonName: string;
  setNewPersonName: (v: string) => void;
  newProjectName: string;
  setNewProjectName: (v: string) => void;
  enrich: EntityEnrichment | null;
  enrichOff: Set<string>;
  setEnrichOff: (v: Set<string>) => void;
  onLinkPerson: (personId: string) => void;
  onCreatePerson: () => void;
  onEnsureProject: () => void;
  onSuggest: () => void;
  onApplyEnrich: () => void;
  onApplyCandidate: (cand: NonNullable<Case['personCandidates']>[number]) => void;
}) {
  return (
    <div className="asset-drawer" data-testid="asset-drawer">
      <details>
        <summary>人物与项目（办完再记也行）</summary>
        <div className="side-section">
          {(c.personIds || []).map((pid) => {
            const p = persons.find((x) => x.id === pid);
            return (
              <div key={pid} className="side-card">
                <strong>{p?.name || pid}</strong>
              </div>
            );
          })}
          {persons.length > 0 && (
            <Select
              size="sm"
              defaultValue=""
              onChange={(e) => {
                const pid = e.target.value;
                if (!pid) return;
                e.currentTarget.value = '';
                onLinkPerson(pid);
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
          <div className="side-card">
            <input
              placeholder="新建人物并挂接…"
              value={newPersonName}
              onChange={(e) => setNewPersonName(e.target.value)}
            />
            <Btn size="sm" disabled={!newPersonName.trim() || busy} onClick={onCreatePerson}>
              新建并挂
            </Btn>
          </div>
          {(c.projectIds || []).map((pid) => {
            const p = projects.find((x) => x.id === pid);
            return (
              <div key={pid} className="side-card">
                <strong>{p?.name || pid}</strong>
              </div>
            );
          })}
          <div className="side-card">
            <input
              placeholder="新建并挂项目名…"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
            />
            <Btn size="sm" disabled={!newProjectName.trim() || busy} onClick={onEnsureProject}>
              挂到项目
            </Btn>
          </div>
          {enrich && (
            <div>
              {(enrich.persons || []).map((p, i) => (
                <label key={i} className="enrich-item">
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
                  {personEnrichPreviewLine(p)}
                </label>
              ))}
              {(enrich.projects || []).map((p, i) => (
                <label key={`pr-${i}`} className="enrich-item">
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
                  {projectEnrichPreviewLine(p)}
                </label>
              ))}
              <Btn size="sm" onClick={onApplyEnrich}>
                采纳画像建议
              </Btn>
            </div>
          )}
          <Btn size="sm" disabled={busy} onClick={onSuggest}>
            生成画像建议
          </Btn>
          {(c.personCandidates || []).map((cand, i) => (
            <div key={i} className="side-card">
              {cand.name}
              <Btn size="sm" onClick={() => onApplyCandidate(cand)}>
                加入画像
              </Btn>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}
