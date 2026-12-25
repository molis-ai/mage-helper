import { Text, View } from '@tarojs/components';
import Taro, { useLoad, useUnload } from '@tarojs/taro';
import { useEffect, useRef, useState } from 'react';
import { Reply } from '../../components/Reply';
import { EditSheet, Sheet } from '../../components/Sheet';
import { Btn, Dock, Mage, Note, Stamp } from '../../components/ui';
import ideas from '../../lib/ideas.json';
import { passToCard } from '../../lib/card';
import { copy } from '../../lib/clipboard';
import { playOf, plays } from '../../lib/engine';
import { onReturn } from '../../lib/lifecycle';
import { loadThreads, saveThread } from '../../lib/store';
import {
  addReply, ago, canChangeScene, changeScene, closeThread, currentSpeech, lastSent, markSent, reopen, undoSent, waitingLabel,
  type Outcome, type Thread,
} from '../../lib/threads';

const OUTCOMES: { key: Outcome; line: string }[] = [
  { key: '管用', line: '成了。下次碰到同样的人，照这个路子来。' },
  { key: '一般', line: '没输就行。想想是话没说对，还是时机没挑对。' },
  { key: '翻车', line: '这锅算我一半。先缓缓，别当场补刀。' },
  { key: '没发', line: '没发也是一种选择。话留着，用得上再拿。' },
];

export default function ThreadPage() {
  const [thread, setThread] = useState<Thread | null>(null);
  const [missing, setMissing] = useState(false);
  const [sheet, setSheet] = useState<'reply' | 'scene' | 'close' | 'sent' | null>(null);
  const latest = useRef<Thread | null>(null);
  latest.current = thread;

  useLoad((query) => {
    const found = loadThreads().find((t) => t.id === query.id);
    if (!found) return setMissing(true);
    setThread(found);
    if (query.reply && found.status === 'waiting') setSheet('reply');
    else if (found.copiedAt && found.status === 'draft') setSheet('sent');
    toEnd();
  });

  // 复制完切去聊天窗口，再回来时问一句发了没
  const stop = useRef<() => void>();
  useEffect(() => {
    stop.current = onReturn(() => {
      const t = latest.current;
      if (t?.status === 'draft' && t.copiedAt) setSheet((now) => now ?? 'sent');
    });
  }, []);
  useUnload(() => stop.current?.());

  function toEnd() {
    setTimeout(() => void Taro.pageScrollTo({ scrollTop: 99999, duration: 200 }), 80);
  }

  function update(next: Thread, scroll = false) {
    if (!saveThread(next)) return;
    setThread(next);
    setSheet(null);
    if (scroll) toEnd();
  }

  if (missing) {
    return (
      <View className="page empty">
        <Mage mood="think" size="lg" />
        <View>这件事已经删掉了</View>
        <Btn onClick={() => Taro.switchTab({ url: '/pages/threads/index' })}>看看别的</Btn>
      </View>
    );
  }
  if (!thread) return <View className="page" />;

  const now = Date.now();
  const idea = ideas.find((i) => i.id === thread.ideaId);
  const outcome = OUTCOMES.find((o) => o.key === thread.outcome);

  function toCard(t: Thread) {
    const play = playOf(t.scene);
    // 默认用场景里的通用说法，不带用户贴进来的原话
    passToCard({
      sit: play?.quote ?? '一条不好回的消息',
      think: play?.judge ?? t.draft.judge,
      sol: lastSent(t) ?? currentSpeech(t),
    });
    void Taro.navigateTo({ url: '/pages/card/index' });
  }

  return (
    <View className="page thread">
      {thread.turns.map((turn, i) => turn.who === 'mage'
        ? <Note key={i}>{turn.text}</Note>
        : (
          <View key={i} className={'turn ' + turn.who}>
            <View className={'bubble ' + turn.who}><Text userSelect>{turn.text}</Text></View>
            <View className="turn-meta">{(turn.who === 'me' ? '已发出 · ' : i ? '对方回复 · ' : '起因 · ') + ago(turn.at, now)}</View>
          </View>
        ))}
      {canChangeScene(thread) && (
        <View className="scene-line" hoverClass="press" onClick={() => setSheet('scene')}>
          <Stamp scene={thread.scene} />
          <Text>{thread.scene ? `马哥按「${thread.scene}」来想` : '没认出是哪种，先给通用回法'}</Text>
          <Text className="underline">换一种</Text>
        </View>
      )}

      {thread.status === 'draft' && <>
        <Note>{thread.draft.judge}</Note>
        <Reply slips={thread.draft.slips} pick={thread.pick} edits={thread.edits}
          onPick={(pick) => update({ ...thread, pick, copiedAt: undefined })}
          onEdit={(text) => {
            const { [thread.pick]: _, ...rest } = thread.edits;
            update({
              ...thread,
              edits: text === undefined ? rest : { ...rest, [thread.pick]: text },
              copiedAt: undefined,
            });
          }} />
        <View className="before"><View className="before-label">发之前</View>{thread.draft.step}</View>
        {idea && (
          <View className="links">
            <View className="link" onClick={() => Taro.navigateTo({ url: '/pages/idea/index?id=' + idea.id })}>
              参考「{idea.title}」
            </View>
          </View>
        )}
        <Dock>
          {thread.copiedAt ? <>
            <Btn onClick={() => copy(currentSpeech(thread))}>再复制一次</Btn>
            <Btn kind="primary" onClick={() => update(markSent(thread, Date.now()), true)}>我发出去了</Btn>
          </> : <>
            {thread.turns.length > 1 && <Btn onClick={() => setSheet('close')}>不用回了</Btn>}
            <Btn kind="primary" onClick={async () => {
              if (await copy(currentSpeech(thread))) update({ ...thread, copiedAt: Date.now() });
            }}>复制这句</Btn>
          </>}
        </Dock>
      </>}

      {thread.status === 'waiting' && <>
        <View className="waiting">
          <View className="waiting-line">{waitingLabel(thread, now)}</View>
          <View className="link" onClick={() => update(undoSent(thread, Date.now()), true)}>其实还没发</View>
        </View>
        <Dock>
          <Btn onClick={() => setSheet('close')}>这事结了</Btn>
          <Btn kind="primary" onClick={() => setSheet('reply')}>对方回我了</Btn>
        </Dock>
      </>}

      {thread.status === 'closed' && <>
        <View className="closing">
          <Mage mood={thread.outcome === '管用' ? 'cheer' : 'wink'} size="lg" />
          <View className="closing-title">{thread.outcome}</View>
          <View>{outcome?.line}</View>
        </View>
        <Dock>
          <Btn onClick={() => update(reopen(thread, Date.now()), true)}>又有下文了</Btn>
          <Btn kind="primary" onClick={() => toCard(thread)}>做张分享卡</Btn>
        </Dock>
      </>}

      {sheet === 'reply' && (
        <EditSheet title="对方回了什么" placeholder="长按对方的消息复制，再点粘贴" submitLabel="想下一句" canPaste
          onClose={() => setSheet(null)}
          onSubmit={(text) => update(addReply(thread, text, Date.now()), true)} />
      )}
      {sheet === 'sent' && (
        <Sheet title="刚才那句，发出去了吗？" onClose={() => setSheet(null)}>
          <View className="quote">{currentSpeech(thread)}</View>
          <View className="row">
            <Btn onClick={() => update({ ...thread, copiedAt: undefined })}>还没，再改改</Btn>
            <Btn kind="primary" onClick={() => update(markSent(thread, Date.now()), true)}>发了</Btn>
          </View>
        </Sheet>
      )}
      {sheet === 'scene' && (
        <Sheet title="更像哪一种？" onClose={() => setSheet(null)}>
          <View className="picks">
            {[...plays.map((p) => p.label), null].map((label) => (
              <View key={label ?? 'none'} className={label === thread.scene ? 'pick on' : 'pick'} hoverClass="press"
                onClick={() => update(changeScene(thread, label, Date.now()))}>
                <Stamp scene={label} />{label ?? '都不像'}
              </View>
            ))}
          </View>
        </Sheet>
      )}
      {sheet === 'close' && (
        <Sheet title="后来怎么样？" onClose={() => setSheet(null)}>
          <View className="picks">
            {OUTCOMES.map(({ key }) => (
              <View key={key} className="pick" hoverClass="press"
                onClick={() => update(closeThread(thread, key, Date.now()), true)}>{key}</View>
            ))}
          </View>
        </Sheet>
      )}
    </View>
  );
}
