import Taro from '@tarojs/taro';
import { MAX_INPUT } from './threads';

/** 微信复制成功会自己弹提示，这里只补一下震动 */
export async function copy(text: string): Promise<boolean> {
  try {
    await Taro.setClipboardData({ data: text });
    if (process.env.TARO_ENV === 'h5') void Taro.showToast({ title: '内容已复制', icon: 'success' });
    else Taro.vibrateShort({ type: 'light' }).catch(() => undefined);
    return true;
  } catch {
    void Taro.showToast({ title: '没复制上，再点一次', icon: 'none' });
    return false;
  }
}

/** 接在已经写的后面，不冲掉用户打的字 */
export async function pasteInto(written: string): Promise<string> {
  try {
    const { data } = await Taro.getClipboardData();
    const copied = (data || '').trim();
    if (!copied) void Taro.showToast({ title: '还没复制内容', icon: 'none' });
    return [written.trim(), copied].filter(Boolean).join('\n').slice(0, MAX_INPUT);
  } catch {
    void Taro.showToast({ title: '没读到，请长按输入框粘贴', icon: 'none' });
    return written;
  }
}
