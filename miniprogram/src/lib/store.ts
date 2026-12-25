import Taro, { useDidShow } from '@tarojs/taro';
import { useCallback, useState } from 'react';
import { isStale, type Thread } from './threads';

const KEY = 'threads.v1';

export function loadThreads(): Thread[] {
  const list = Taro.getStorageSync(KEY);
  return Array.isArray(list) ? list : [];
}

function save(list: Thread[]): boolean {
  try {
    Taro.setStorageSync(KEY, list);
  } catch {
    void Taro.showModal({
      title: '没存下来',
      content: '手机里给小程序的空间可能满了。到「跟进」删掉几件旧的再试。',
      showCancel: false,
    });
    return false;
  }
  refreshBadge(list);
  return true;
}

export function saveThread(thread: Thread): boolean {
  const list = loadThreads();
  const at = list.findIndex((t) => t.id === thread.id);
  if (at < 0) list.unshift(thread);
  else list[at] = thread;
  return save(list);
}

export function removeThread(id: string): boolean {
  return save(loadThreads().filter((t) => t.id !== id));
}

const UNSENT = 'unsent.v1';
export const loadUnsent = (): string => Taro.getStorageSync(UNSENT) || '';
export function saveUnsent(text: string) {
  try {
    Taro.setStorageSync(UNSENT, text);
  } catch {
    // 存不下就算了，页面还开着时字都在
  }
}

export function clearThreads(): boolean {
  saveUnsent('');
  return save([]);
}

/** 「跟进」角标只数需要动手的：没发出去的，和等了一天以上的 */
export function refreshBadge(list = loadThreads()) {
  const count = list.filter((t) => t.status === 'draft' || isStale(t, Date.now())).length;
  const done = count
    ? Taro.setTabBarBadge({ index: 1, text: count > 99 ? '99+' : String(count) })
    : Taro.removeTabBarBadge({ index: 1 });
  // 不在标签页时微信会报错，下次回到标签页会再刷新
  Promise.resolve(done).catch(() => undefined);
}

export function useThreads(): [Thread[], () => void] {
  const [list, setList] = useState<Thread[]>([]);
  const reload = useCallback(() => {
    const next = loadThreads();
    setList(next);
    refreshBadge(next);
  }, []);
  useDidShow(reload);
  return [list, reload];
}

/** switchTab 带不了参数，借这里把内容递给首页 */
export type Handoff = { text?: string; scene?: string; ideaId?: string };
let handoff: Handoff | null = null;

export function goHome(next: Handoff) {
  handoff = next;
  void Taro.switchTab({ url: '/pages/home/index' });
}

export function takeHandoff(): Handoff | null {
  const next = handoff;
  handoff = null;
  return next;
}
