import { ScrollView, View } from '@tarojs/components';
import Taro from '@tarojs/taro';
import { useState } from 'react';
import { Chip } from '../../components/ui';
import ideas from '../../lib/ideas.json';

const WHO = ['老板', '同事', '下属', '跨团队', '客户'];

export default function Ideas() {
  const [who, setWho] = useState('');
  const list = ideas.filter((idea) => !who || idea.who.includes(who));
  return (
    <View className="page ideas">
      <ScrollView scrollX enhanced showScrollbar={false} className="filter">
        <View className="filter-row">
          <Chip on={!who} onClick={() => setWho('')}>都看看</Chip>
          {WHO.map((name) => <Chip key={name} on={who === name} onClick={() => setWho(name)}>对{name}</Chip>)}
        </View>
      </ScrollView>
      {list.map((idea) => (
        <View key={idea.id} className="idea" hoverClass="press"
          onClick={() => Taro.navigateTo({ url: '/pages/idea/index?id=' + idea.id })}>
          <View className="idea-title">{idea.title}</View>
          <View className="idea-body">{idea.body}</View>
        </View>
      ))}
    </View>
  );
}
