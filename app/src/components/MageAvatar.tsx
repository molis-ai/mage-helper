import type { ReactNode } from 'react';

/** 马哥 IP 头像素材（public/avatars） */
export type MageMood = 'idle' | 'think' | 'cheer' | 'wink' | 'smirk' | 'guide';

const MOOD_SRC: Record<MageMood, string> = {
  // 默认友好正脸
  idle: '/avatars/mage-5.jpg',
  // 拆局 / 分析：扶镜思考
  think: '/avatars/mage-3.jpg',
  // 高能 / 搞定：荧光笔
  cheer: '/avatars/mage-2.jpg',
  // 损一点：马克笔侧脸
  wink: '/avatars/mage-1.jpg',
  smirk: '/avatars/mage-1.jpg',
  // 讲解 / 话术：指清单
  guide: '/avatars/mage-4.jpg',
};

const MOOD_ALT: Record<MageMood, string> = {
  idle: '马哥 · 待机',
  think: '马哥 · 拆局中',
  cheer: '马哥 · 高能',
  wink: '马哥 · 损友',
  smirk: '马哥 · 损友',
  guide: '马哥 · 指点',
};

export function mageSrc(mood: MageMood = 'idle', small = false): string {
  const base = MOOD_SRC[mood] || MOOD_SRC.idle;
  if (!small) return base;
  // thumbs: mage-N-sm.jpg
  return base.replace(/mage-(\d)\.jpg$/, 'mage-$1-sm.jpg');
}

/** 马哥头像 — 项目 IP 插画，按 mood 切换 */
export function MageAvatar({
  size = 48,
  mood = 'idle',
  className = '',
  bounce = false,
}: {
  size?: number;
  mood?: MageMood;
  className?: string;
  bounce?: boolean;
}) {
  const useSm = size <= 40;
  const src = mageSrc(mood, useSm);

  return (
    <div
      className={`mage mage-photo ${bounce ? 'mage-bounce' : ''} ${className}`}
      style={{ width: size, height: size }}
      aria-label={MOOD_ALT[mood] || '马哥'}
      role="img"
    >
      <img src={src} alt={MOOD_ALT[mood] || '马哥'} width={size} height={size} draggable={false} />
    </div>
  );
}

/** 马哥对话框气泡 */
export function MageBubble({
  children,
  mood = 'idle',
  who = '马哥',
}: {
  children: ReactNode;
  mood?: MageMood;
  who?: string;
}) {
  return (
    <div className="bubble">
      <MageAvatar size={44} mood={mood} className="sm" />
      <div>
        <div className="who">{who}</div>
        <div className="bubble-body">{children}</div>
      </div>
    </div>
  );
}

/** 空态 / 欢迎大头：带黄底贴纸感 */
export function MageHero({
  mood = 'cheer',
  size = 120,
  caption,
}: {
  mood?: MageMood;
  size?: number;
  caption?: string;
}) {
  return (
    <div className="mage-hero">
      <div className="mage-hero-ring" style={{ width: size + 16, height: size + 16 }}>
        <MageAvatar size={size} mood={mood} bounce />
      </div>
      {caption && <div className="mage-hero-cap">{caption}</div>}
    </div>
  );
}
