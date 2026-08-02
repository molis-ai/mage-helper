/** 工作台异步阶段文案（纯函数，便于测） */

export type WorkbenchStage =
  | 'idle'
  | 'loading'
  | 'analyze'
  | 'advice'
  | 'confirm'
  | 'revise'
  | 'rewrite'
  | 'enrich'
  | 'material'
  | 'asset'
  | 'delete'
  | 'other';

const LABELS: Record<WorkbenchStage, string> = {
  idle: '',
  loading: '加载事情…',
  analyze: '拆局中：穿透表面、对齐事实…',
  advice: '给方案中：组织判断与可抄话术…',
  confirm: '记录确认：同步事实与目标…',
  revise: '根据对方回复重算方案…',
  rewrite: '改写话术中…',
  enrich: '从材料提炼人物/项目…',
  material: '写入材料…',
  asset: '更新人物/项目挂接…',
  delete: '删除中…',
  other: '马哥处理中…',
};

export function busyStageLabel(stage: WorkbenchStage | string | null | undefined): string {
  if (!stage || stage === 'idle') return '';
  if (stage in LABELS) return LABELS[stage as WorkbenchStage];
  return LABELS.other;
}

/** 是否应展示忙碌条（有非空文案） */
export function isBusyVisible(stage: WorkbenchStage | string | null | undefined): boolean {
  return busyStageLabel(stage).length > 0;
}
