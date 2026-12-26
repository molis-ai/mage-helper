import { Text, View, type ITouchEvent } from '@tarojs/components';
import Taro from '@tarojs/taro';
import { useRef, useState } from 'react';
import { Btn, Mage, Stamp } from '../../components/ui';
import { removeThread, useThreads } from '../../lib/store';
import { ago, groupThreads, isStale, titleOf, waitingLabel, type Thread } from '../../lib/threads';

export default function Threads() {
  const [threads, reload] = useThreads();
  const [swiped, setSwiped] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const start = useRef({ x: 0, y: 0 });
  const now = Date.now();
  const { draft, waiting, closed } = groupThreads(threads);

  function open(t: Thread, reply = false) {
    if (swiped) return setSwiped(null);
    void Taro.navigateTo({ url: `/pages/thread/index?id=${t.id}${reply ? '&reply=1' : ''}` });
  }

  async function remove(t: Thread) {
    const { confirm } = await Taro.showModal({
      title: '删掉这件事？',
      content: '来回记录会一起删掉，找不回来。',
      confirmText: '删掉',
      confirmColor: '#c8391b',
    });
    setSwiped(null);
    if (confirm && removeThread(t.id)) reload();
  }

  function row(t: Thread) {
    const label = t.status === 'waiting' ? waitingLabel(t, now)
      : t.status === 'closed' ? `${t.outcome} · ${ago(t.updatedAt, now)}`
      : t.copiedAt ? '复制了，发出去了吗？' : t.turns.length > 1 ? '对方回了，等你接话' : '还没发出去';
    return (
      <View key={t.id} className="row-clip">
        <View className="row-delete" onClick={() => remove(t)}>删除</View>
        <View className={swiped === t.id ? 'item swiped' : 'item'} hoverClass="item-press"
          onClick={() => open(t)}
          onLongPress={() => remove(t)}
          onTouchStart={(e) => {
            const [touch] = (e as ITouchEvent).touches;
            start.current = { x: touch.clientX, y: touch.clientY };
          }}
          onTouchEnd={(e) => {
            const [touch] = (e as ITouchEvent).changedTouches;
            const dx = touch.clientX - start.current.x;
            const dy = touch.clientY - start.current.y;
            if (Math.abs(dx) < 36 || Math.abs(dy) > Math.abs(dx)) return;
            setSwiped(dx < 0 ? t.id : null);
          }}>
          <Stamp scene={t.scene} dim={t.status === 'closed'} />
          <View className="item-text">
            <View className="item-title">{titleOf(t)}</View>
            <View className={isStale(t, now) ? 'small stale' : 'small'}>{label}</View>
          </View>
          {t.status === 'waiting'
            ? <View className="item-action" hoverClass="press" hoverStopPropagation
                onClick={(e) => { e.stopPropagation(); open(t, true); }}>回我了</View>
            : <Text className="arrow">›</Text>}
        </View>
      </View>
    );
  }

  if (!threads.length) {
    return (
      <View className="page empty">
        <Mage mood="guide" size="lg" />
        <View className="empty-title">还没有要跟进的事</View>
        <View>贴一句难回的话。发出去以后，这里帮你记着谁还没回。</View>
        <Btn kind="primary" onClick={() => Taro.switchTab({ url: '/pages/home/index' })}>去贴一句</Btn>
      </View>
    );
  }

  return (
    <View className="page list">
      {draft.length > 0 && <><View className="section-title">该你说话了</View>{draft.map(row)}</>}
      {waiting.length > 0 && <><View className="section-title">等对方回</View>{waiting.map(row)}</>}
      {closed.length > 0 && <>
        <View className="section-title fold" onClick={() => setShowClosed(!showClosed)}>
          已经结了 {closed.length} 件<Text className="underline">{showClosed ? '收起' : '展开'}</Text>
        </View>
        {(showClosed || (!draft.length && !waiting.length)) && closed.map(row)}
      </>}
      <View className="hint small">左滑或长按可以删除</View>
    </View>
  );
}
