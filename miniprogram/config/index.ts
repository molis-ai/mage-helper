import path from 'node:path';
import { defineConfig } from '@tarojs/cli';

// 话术库只有一份，放在桌面版里，小程序构建时直接打包进来。
const shared = path.resolve(__dirname, '../../app/src/lib');

export default defineConfig({
  projectName: 'mage-miniprogram',
  date: '2026-12-24',
  designWidth: 375,
  deviceRatio: { 375: 2, 750: 1 },
  sourceRoot: 'src',
  outputRoot: process.env.TARO_ENV === 'h5' ? 'dist-h5' : 'dist',
  framework: 'react',
  compiler: { type: 'webpack5', prebundle: { enable: false } },
  cache: { enable: false },
  plugins: [],
  mini: {
    compile: { include: [shared] },
    postcss: { pxtransform: { enable: true }, cssModules: { enable: false } },
  },
  h5: {
    publicPath: '/',
    staticDirectory: 'static',
    router: { mode: 'hash' },
    devServer: { port: 10186, open: false },
    postcss: { pxtransform: { enable: true }, cssModules: { enable: false } },
  },
});
