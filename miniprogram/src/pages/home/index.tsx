import { Text, Textarea, View } from '@tarojs/components';
import Taro, { useDidHide, useDidShow, useLoad, useShareAppMessage, useShareTimeline } from '@tarojs/taro';
import { useRef, useState } from 'react';
import { Btn, Chip, Mage, Stamp } from '../../components/ui';
import { pasteInto } from '../../lib/clipboard';
import { lookup, plays } from '../../lib/engine';
import { loadUnsent, saveThread, saveUnsent, takeHandoff, useThreads } from '../../lib/store';
import { addReply, ago, groupThreads, isStale, MAX_INPUT, startThread, titleOf } from '../../lib/threads';

export default function Home() {
  const [threads] = useThreads();
  const [text, setText] = useState('');
  /** 从例句或主意带过来的场景，优先于自动识别 */
  const [given, setGiven] = useState<{ scene?: string; ideaId?: string }>({});
  /** 这句话接在哪件事后面，null 是新的一件 */
  const [joinId, setJoinId] = useState<string | null>(null);

  // 微信随时会回收后台的小程序，写到一半的字先留着
  const unsent = useRef('');
  unsent.current = text;
  useLoad(() => setText(loadUnsent()));
  useDidHide(() => saveUnsent(unsent.current));

  useDidShow(() => {
    const next = takeHandoff();
    if (!next) return;
    setGiven({ scene: next.scene, ideaId: next.ideaId });
    setJoinId(null);
    if (next.text) setText(next.text);
    void Taro.pageScrollTo({ scrollTop: 0, duration: 0 });
  });

  const title = '这句话，怎么回？';
  useShareAppMessage(() => ({ title: title + '马哥替你想两种说法', path: '/pages/home/index' }));
  useShareTimeline(() => ({ title }));

  const now = Date.now();
  const { draft, waiting } = groupThreads(threads);
  const open = draft[0] ?? waiting.find((t) => isStale(t, now));
  const filled = !!text.trim();
  const scene = given.scene ?? lookup(text)?.label ?? null;
  const join = waiting.find((t) => t.id === joinId);

  function submit() {
    const thread = join
      ? addReply(join, text, Date.now())
      : startThread(text, scene, Date.now(), given.ideaId);
    if (!saveThread(thread)) return;
    setText('');
    setGiven({});
    setJoinId(null);
    void Taro.navigateTo({ url: '/pages/thread/index?id=' + thread.id });
  }

  return (
    <View className="page home">
      <View className="hero">
        <View>
          <View className="hero-title">这句话，</View>
          <View className="hero-title"><Text className="marker">怎么回</Text>？</View>
        </View>
        <Mage mood="wink" size="lg" />
      </View>

      {open && !filled && (
        <View className="resume" hoverClass="press" onClick={() => Taro.navigateTo({ url: '/pages/thread/index?id=' + open.id })}>
          <Stamp scene={open.scene} />
          <View className="resume-text">
            <View className="resume-title">{titleOf(open)}</View>
            <View className="small">
              {open.status === 'waiting' ? '发出去一天多了，对方回了吗？' : open.copiedAt ? '上次复制了，发出去了吗？' : '回复还没发出去'}
            </View>
          </View>
          <Text className="arrow">›</Text>
        </View>
      )}

      <View className="composer">
        {given.scene && (
          <View className="composer-tag">
            <Chip on onClick={() => setGiven({ ...given, scene: undefined })}>{given.scene} ×</Chip>
          </View>
        )}
        <Textarea
          className="field composer-field"
          value={text}
          placeholder="贴上对方那句话，或者说说发生了什么"
          placeholderClass="placeholder"
          maxlength={MAX_INPUT}
          cursorSpacing={150}
          showConfirmBar={false}
          disableDefaultPadding
          onInput={(e) => setText(e.detail.value)}
        />
        <View className="composer-bar">
          <View className="paste" hoverClass="press" onClick={async () => setText(await pasteInto(text))}>粘贴刚复制的</View>
          {filled && <View className="paste quiet" onClick={() => setText('')}>清空</View>}
        </View>
        {filled && waiting.length > 0 && (
          <View className="join">
            <View className="small">这句话是</View>
            <View className="chips">
              <Chip on={!join} onClick={() => setJoinId(null)}>新的一件事</Chip>
              {waiting.slice(0, 3).map((t) => (
                <Chip key={t.id} on={joinId === t.id} onClick={() => setJoinId(t.id)}>
                  {(t.scene ?? titleOf(t).slice(0, 6)) + '的回复 · ' + ago(t.updatedAt, now)}
                </Chip>
              ))}
            </View>
          </View>
        )}
        <Btn kind="primary" disabled={!filled} onClick={submit}>
          {join ? '接着想下一句' : filled && scene ? `按「${scene}」想两句` : '帮我想两句'}
        </Btn>
      </View>
      <View className="privacy small" onClick={() => Taro.navigateTo({ url: '/pages/about/index' })}>
        内容只存在这台手机的微信里。<Text className="underline">数据说明</Text>
      </View>

      <View className="section-title">手头没原话？挑一种看看</View>
      <View className="scenes">
        {plays.map((play, i) => (
          <View key={play.label} className="scene" hoverClass="press"
            onClick={() => Taro.navigateTo({ url: '/pages/play/index?s=' + i })}>
            <View className="scene-head"><Stamp scene={play.label} /><Text>{play.label}</Text></View>
            <Text className="scene-quote" maxLines={2}>{play.quote}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
