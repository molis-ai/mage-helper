export default defineAppConfig({
  pages: [
    'pages/home/index',
    'pages/threads/index',
    'pages/ideas/index',
    'pages/play/index',
    'pages/idea/index',
    'pages/thread/index',
    'pages/card/index',
    'pages/about/index',
  ],
  window: {
    navigationBarBackgroundColor: '#fff8ec',
    navigationBarTextStyle: 'black',
    navigationBarTitleText: '马哥的馊主意',
    backgroundColor: '#fff8ec',
    backgroundTextStyle: 'dark',
  },
  tabBar: {
    color: '#756552',
    selectedColor: '#1c1410',
    backgroundColor: '#fffdf8',
    borderStyle: 'white',
    list: [
      { pagePath: 'pages/home/index', text: '回话', iconPath: 'assets/tab/reply.png', selectedIconPath: 'assets/tab/reply-on.png' },
      { pagePath: 'pages/threads/index', text: '跟进', iconPath: 'assets/tab/follow.png', selectedIconPath: 'assets/tab/follow-on.png' },
      { pagePath: 'pages/ideas/index', text: '主意', iconPath: 'assets/tab/idea.png', selectedIconPath: 'assets/tab/idea-on.png' },
    ],
  },
  __usePrivacyCheck__: true,
  lazyCodeLoading: 'requiredComponents',
});
