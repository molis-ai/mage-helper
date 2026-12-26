import Taro from '@tarojs/taro';

/** 离开小程序再回来时触发。页面自己的 onShow 分不清是切后台还是跳页面。 */
export function onReturn(run: () => void): () => void {
  if (process.env.TARO_ENV === 'h5') {
    const listen = () => { if (document.visibilityState === 'visible') run(); };
    document.addEventListener('visibilitychange', listen);
    return () => document.removeEventListener('visibilitychange', listen);
  }
  Taro.onAppShow(run);
  return () => Taro.offAppShow(run);
}
