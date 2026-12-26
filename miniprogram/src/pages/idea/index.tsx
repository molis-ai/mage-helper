import { View } from '@tarojs/components';
import { useLoad, useShareAppMessage, useShareTimeline } from '@tarojs/taro';
import { useState } from 'react';
import { Btn, Dock, Note } from '../../components/ui';
import ideas from '../../lib/ideas.json';
import { goHome } from '../../lib/store';

export default function IdeaPage() {
  const [idea, setIdea] = useState(ideas[0]);
  useLoad((query) => {
    const found = ideas.find((i) => i.id === query.id);
    if (found) setIdea(found);
  });
  useShareAppMessage(() => ({ title: `${idea.title}：${idea.body}`, path: '/pages/idea/index?id=' + idea.id }));
  useShareTimeline(() => ({ title: `${idea.title}：${idea.body}`, query: 'id=' + idea.id }));

  return (
    <View className="page">
      <View className="idea-head">{idea.title}</View>
      <View className="idea-when">{idea.scene}，{idea.signal}</View>
      <View className="idea-lead">{idea.body}</View>
      <View className="steps">
        {idea.steps.map((step, i) => (
          <View key={step} className="step"><View className="step-no">{i + 1}</View>{step}</View>
        ))}
      </View>
      <Note mood="wink">{idea.caution}</Note>
      <Dock>
        <Btn openType="share">转给朋友</Btn>
        <Btn kind="primary" onClick={() => goHome({ text: idea.prefill, ideaId: idea.id })}>用在我的事上</Btn>
      </Dock>
    </View>
  );
}
