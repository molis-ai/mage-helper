/** 聊天材料说话人标签（与后端 domain::speaker_parsed_tag 对齐） */

export type SpeakerRole = 'me' | 'other' | 'unlabeled' | '';

export function speakerParsedTag(role: SpeakerRole | string): string {
  const r = (role || '').trim();
  if (r === 'me' || r === '我' || r === '主要是我') return 'speaker:me';
  if (r === 'other' || r === '对方' || r === '主要是对方') return 'speaker:other';
  if (!r || r === 'unlabeled') return 'speaker:unlabeled';
  if (r.startsWith('speaker:')) return r;
  return `speaker:${r}`;
}

export function speakerLabelZh(parsed: string | null | undefined): string {
  switch (parsed || '') {
    case 'speaker:me':
    case 'me':
      return '主要是我';
    case 'speaker:other':
    case 'other':
      return '主要是对方';
    case 'speaker:unlabeled':
    case 'unlabeled':
    case '':
      return '未标注说话人';
    default:
      return '材料';
  }
}
