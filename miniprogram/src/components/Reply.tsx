import { Swiper, SwiperItem, Text, View } from '@tarojs/components';
import Taro from '@tarojs/taro';
import { useState } from 'react';
import { restyle, shortOf, type Slip, type Tone } from '../lib/engine';
import { countLines } from '../lib/layout';
import { EditSheet } from './Sheet';
import { Chip } from './ui';

const MAX_LINES = 11;
/** 轮播的边距在网页里只认 px */
const margin = (n: number) => (process.env.TARO_ENV === 'h5' ? n + 'px' : Taro.pxTransform(n));

/** 左右滑的黄纸条：一张纸条一个目标，点纸条直接改 */
export function Reply({ slips, pick, edits, onPick, onEdit }: {
  slips: Slip[];
  pick: number;
  edits: Record<number, string>;
  onPick: (index: number) => void;
  /** undefined 表示还原 */
  onEdit: (text: string | undefined) => void;
}) {
  const [editing, setEditing] = useState(false);
  const texts = slips.map((slip, i) => edits[i] ?? slip.speech);
  const text = texts[pick];
  const lines = Math.min(MAX_LINES, Math.max(3, ...texts.map((t) => countLines(t, 14))));
  const many = slips.length > 1;
  const short = shortOf(text);
  const tones: Tone[] = short ? ['短一点', '软一点', '硬一点'] : ['软一点', '硬一点'];

  return (
    <View className="reply">
      <View className="goals">
        {slips.map((slip, i) => (
          <View key={slip.goal} className={i === pick ? 'goal on' : 'goal'} onClick={() => onPick(i)}>
            {slip.goal}
          </View>
        ))}
      </View>
      <Swiper
        className="slips"
        style={{ height: Taro.pxTransform(lines * 29 + 52) }}
        current={pick}
        duration={240}
        previousMargin={margin(20)}
        nextMargin={margin(many ? 34 : 10)}
        onChange={(e) => { if (e.detail.current !== pick) onPick(e.detail.current); }}
      >
        {slips.map((slip, i) => (
          <SwiperItem key={slip.goal}>
            <View className={'slip slip-' + (i % 2)} hoverClass="slip-press"
              onClick={() => (i === pick ? setEditing(true) : onPick(i))}>
              <Text className="slip-text" maxLines={MAX_LINES}>{texts[i]}</Text>
            </View>
          </SwiperItem>
        ))}
      </Swiper>
      <View className="tools">
        <Chip onClick={() => setEditing(true)}>自己改</Chip>
        {tones.map((tone) => (
          <Chip key={tone} onClick={() => onEdit(restyle(text, tone))}>{tone}</Chip>
        ))}
        {edits[pick] !== undefined && <Chip onClick={() => onEdit(undefined)}>还原</Chip>}
      </View>
      {editing && (
        <EditSheet title="改成你平时说话的样子" initial={text} placeholder="写你想发的话" submitLabel="用这版"
          onClose={() => setEditing(false)}
          onSubmit={(next) => {
            onEdit(next === slips[pick].speech ? undefined : next);
            setEditing(false);
          }} />
      )}
    </View>
  );
}
