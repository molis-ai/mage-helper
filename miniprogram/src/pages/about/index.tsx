import { View } from '@tarojs/components';
import Taro from '@tarojs/taro';
import { Btn } from '../../components/ui';
import { clearThreads, useThreads } from '../../lib/store';

export default function About() {
  const [threads, reload] = useThreads();

  async function clear() {
    const { confirm } = await Taro.showModal({
      title: '清空全部记录？',
      content: `${threads.length} 件事和来回记录都会删掉，找不回来。`,
      confirmText: '清空',
      confirmColor: '#c8391b',
    });
    if (!confirm || !clearThreads()) return;
    reload();
    void Taro.showToast({ title: '清空了', icon: 'success' });
  }

  return (
    <View className="page about">
      <View className="about-title">内容存在哪</View>
      <View>你贴进来的话、改过的回复和跟进记录，只存在这台手机的微信里，不上传。删掉小程序或清理微信缓存后，记录会一起没掉。</View>
      <View className="about-title">回复从哪来</View>
      <View>马哥按你说的情况，从写好的话术里挑，不调用 AI 模型。发之前请对照自己的实际情况改一改。小程序不会替你发消息。</View>
      <View className="about-title">剪贴板</View>
      <View>只在你点「粘贴」时读取一次。</View>
      <View className="about-title">分享</View>
      <View>转给朋友时只带场景或主意，不带你写的内容。分享卡上的字由你自己决定，发之前看一眼有没有人名、公司和数字。</View>
      <View className="about-foot">
        <Btn disabled={!threads.length} onClick={clear}>{threads.length ? `清空 ${threads.length} 条记录` : '还没有记录'}</Btn>
        <View className="small">马哥的馊主意 · Molis AI 出品</View>
      </View>
    </View>
  );
}
