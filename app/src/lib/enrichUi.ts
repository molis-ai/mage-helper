/**
 * 人事物沉淀：采纳前过滤空壳建议（与 Rust apply_entity_enrichment 规则对齐）。
 * 仅姓名 / 仅项目名的新建项不应提交；有实质字段才可写入。
 */
import type {
  EntityEnrichment,
  PersonEnrichItem,
  ProjectEnrichItem,
} from './types';

export function personEnrichHasSubstance(p: PersonEnrichItem | null | undefined): boolean {
  if (!p) return false;
  return Boolean(
    (p.roleHint || '').trim() ||
      (p.howToWork || '').trim() ||
      (p.caresAbout || '').trim() ||
      (p.notes || '').trim(),
  );
}

export function projectEnrichHasSubstance(p: ProjectEnrichItem | null | undefined): boolean {
  if (!p) return false;
  return Boolean(
    (p.goalOneLiner || '').trim() ||
      (p.risks || []).some((r) => (r || '').trim()) ||
      (p.blockers || []).some((b) => (b || '').trim()),
  );
}

/**
 * 勾选子集交给 apply；空壳项仍提交（后端对「新建」跳过、对「已有」可挂接补字段）。
 * skipped 仅作 UI 提示：空壳新建会被后端跳过。
 */
export function filterEnrichForApply(
  enrich: EntityEnrichment,
  off: Set<string>,
): { ready: EntityEnrichment; skipped: string[] } {
  const skipped: string[] = [];
  const persons = (enrich.persons || []).filter((p, i) => {
    if (off.has(`p-${i}`)) return false;
    if (!(p.name || '').trim()) return false;
    if (!personEnrichHasSubstance(p)) {
      skipped.push(`人物「${p.name}」画像偏空（新建将被跳过）`);
    }
    return true;
  });
  const projects = (enrich.projects || []).filter((p, i) => {
    if (off.has(`pr-${i}`)) return false;
    if (!(p.name || '').trim()) return false;
    if (!projectEnrichHasSubstance(p)) {
      skipped.push(`项目「${p.name}」上下文偏空（新建将被跳过）`);
    }
    return true;
  });
  return {
    ready: {
      ...enrich,
      persons,
      projects,
    },
    skipped,
  };
}

export function personEnrichPreviewLine(p: PersonEnrichItem): string {
  const bits = [
    p.name,
    p.roleHint ? `角色:${p.roleHint}` : '',
    p.howToWork ? `合作:${p.howToWork}` : '',
    p.caresAbout ? `关心:${p.caresAbout}` : '',
  ].filter(Boolean);
  const shell = personEnrichHasSubstance(p) ? '' : ' · 空壳将跳过';
  return `${bits.join(' · ')}${p.link === false ? '（不挂）' : '（挂接）'}${shell}`;
}

export function projectEnrichPreviewLine(p: ProjectEnrichItem): string {
  const risk = (p.risks || []).filter(Boolean).slice(0, 2).join('；');
  const block = (p.blockers || []).filter(Boolean).slice(0, 2).join('；');
  const bits = [
    p.name,
    p.goalOneLiner ? `目标:${p.goalOneLiner}` : '',
    risk ? `风险:${risk}` : '',
    block ? `卡点:${block}` : '',
  ].filter(Boolean);
  const shell = projectEnrichHasSubstance(p) ? '' : ' · 空壳将跳过';
  return `${bits.join(' · ')}${shell}`;
}
