import { View } from '@tarojs/components';
import Taro, { useLoad, useShareAppMessage, useShareTimeline } from '@tarojs/taro';
import { useState } from 'react';
import { Reply } from '../../components/Reply';
import { Btn, Dock, Note } from '../../components/ui';
import { copy } from '../../lib/clipboard';
import { firstDraft, plays } from '../../lib/engine';
import { goHome } from '../../lib/store';
import { passToCard } from '../../lib/card';

/** 一种场景的现成回法，也是分享出去后别人打开的第一页 */
export default function PlayPage() {
  const [index, setIndex] = useState(0);
  const [pick, setPick] = useState(0);
  const [edits, setEdits] = useState<Record<number, string>>({});

  useLoad((query) => {
    const s = Number(query.s);
    if (!plays[s]) return;
    setIndex(s);
    setPick(query.o === '1' ? 1 : 0);
    void Taro.setNavigationBarTitle({ title: plays[s].label });
  });

  const play = plays[index];
  const draft = firstDraft(play.label);
  const speech = edits[pick] ?? draft.slips[pick].speech;

  // 只分享场景编号，改过的话不会跟着出去
  const title = `「${play.quote}」怎么回？`;
  useShareAppMessage(() => ({ title, path: `/pages/play/index?s=${index}&o=${pick}` }));
  useShareTimeline(() => ({ title, query: `s=${index}&o=${pick}` }));

  return (
    <View className="page">
      <View className="bubble them">{play.quote}</View>
      <Note>{play.judge}</Note>
      <Reply slips={draft.slips} pick={pick} edits={edits} onPick={setPick}
        onEdit={(text) => setEdits((all) => {
          const { [pick]: _, ...rest } = all;
          return text === undefined ? rest : { ...rest, [pick]: text };
        })} />
      <View className="before"><View className="before-label">发之前</View>{play.step}</View>
      <View className="links">
        <View className="link" hoverClass="press" onClick={() => goHome({ scene: play.label })}>换成我自己的事</View>
        <View className="link" hoverClass="press" onClick={() => {
          passToCard({ sit: play.quote, think: play.judge, sol: speech });
          void Taro.navigateTo({ url: '/pages/card/index' });
        }}>做张分享卡</View>
      </View>
      <Dock>
        <Btn openType="share">转给朋友</Btn>
        <Btn kind="primary" onClick={() => copy(speech)}>复制这句</Btn>
      </Dock>
    </View>
  );
}
