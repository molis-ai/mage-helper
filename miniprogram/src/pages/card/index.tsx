import { Canvas, Image, Switch, Text, View } from '@tarojs/components';
import Taro, { useReady } from '@tarojs/taro';
import { useRef, useState } from 'react';
import { EditSheet } from '../../components/Sheet';
import { Btn, Dock } from '../../components/ui';
import { drawCard, takeCard, type CardText } from '../../lib/card';

const ROWS: { key: keyof CardText; label: string }[] = [
  { key: 'sit', label: '情景' },
  { key: 'think', label: '思路' },
  { key: 'sol', label: '这么回' },
];

export default function CardPage() {
  const [card, setCard] = useState(takeCard);
  const [off, setOff] = useState<Partial<Record<keyof CardText, boolean>>>({});
  const [image, setImage] = useState('');
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<keyof CardText | null>(null);
  const turn = useRef(0);

  async function draw(text: CardText, hidden: typeof off) {
    const mine = ++turn.current;
    setFailed(false);
    try {
      const path = await drawCard({
        sit: hidden.sit ? '' : text.sit,
        think: hidden.think ? '' : text.think,
        sol: hidden.sol ? '' : text.sol,
      });
      if (mine === turn.current) setImage(path);
    } catch {
      if (mine === turn.current) setFailed(true);
    }
  }
  useReady(() => void draw(card, off));

  const shown = ROWS.filter(({ key }) => !off[key] && card[key].trim());

  async function send() {
    if (process.env.TARO_ENV === 'h5') {
      const link = document.createElement('a');
      link.href = image;
      link.download = '马哥的馊主意.png';
      link.click();
      return;
    }
    try {
      // 微信自带的图片菜单：发给朋友、发朋友圈、收藏、存到手机
      await Taro.showShareImageMenu({ path: image });
    } catch (error) {
      // 用户自己关掉菜单也会走到这里
      if (String((error as { errMsg?: string }).errMsg).includes('cancel')) return;
      void Taro.previewImage({ urls: [image] });
    }
  }

  return (
    <View className="page card-page">
      {failed
        ? <View className="card-failed">图没画出来<Btn onClick={() => draw(card, off)}>再试一次</Btn></View>
        : image
          ? <Image className="card-image" src={image} mode="widthFix" showMenuByLongpress />
          : <View className="card-failed">正在画…</View>}
      <View className="card-rows">
        {ROWS.map(({ key, label }) => (
          <View key={key} className="card-row">
            <View className="card-row-text" hoverClass="press" onClick={() => setEditing(key)}>
              <View className="card-row-label">{label}<Text className="underline">改</Text></View>
              <Text className={off[key] ? 'card-row-body off' : 'card-row-body'} maxLines={1}>{card[key] || '没有内容'}</Text>
            </View>
            <Switch color="#1c1410" checked={!off[key]} disabled={!off[key] && shown.length === 1}
              onChange={(e) => {
                const next = { ...off, [key]: !e.detail.value };
                setOff(next);
                void draw(card, next);
              }} />
          </View>
        ))}
      </View>
      <View className="small">发之前看一眼，有没有人名、公司和业务数字。</View>
      <Canvas type="2d" id="card" canvasId="card" className="card-canvas" />
      <Dock>
        <Btn kind="primary" disabled={!image || failed || !shown.length} onClick={send}>发给朋友或存到手机</Btn>
      </Dock>
      {editing && (
        <EditSheet title={'改「' + ROWS.find((r) => r.key === editing)!.label + '」'} initial={card[editing]}
          placeholder="写你想放在卡上的话" submitLabel="改好了" onClose={() => setEditing(null)}
          onSubmit={(text) => {
            const next = { ...card, [editing]: text };
            setCard(next);
            setEditing(null);
            void draw(next, off);
          }} />
      )}
    </View>
  );
}
