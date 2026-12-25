import { Button, Image, Text, View, type ButtonProps } from '@tarojs/components';
import type { ReactNode } from 'react';
import cheer from '../assets/mage/cheer.jpg';
import guide from '../assets/mage/guide.jpg';
import think from '../assets/mage/think.jpg';
import wink from '../assets/mage/wink.jpg';
import { STAMPS } from '../lib/engine';

const FACES = { cheer, guide, think, wink };

export function Mage({ mood, size = 'sm' }: { mood: keyof typeof FACES; size?: 'sm' | 'lg' }) {
  return <Image className={'mage mage-' + size} src={FACES[mood]} mode="aspectFill" />;
}

export function Btn({ kind = 'plain', disabled, children, ...rest }: ButtonProps & {
  kind?: 'primary' | 'plain';
  children: ReactNode;
}) {
  return (
    <Button {...rest} disabled={disabled || undefined} className={`btn btn-${kind}${disabled ? ' btn-off' : ''}`}
      hoverClass="btn-press" hoverStayTime={60}>
      {children}
    </Button>
  );
}

export function Chip({ on, onClick, children }: { on?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <View className={on ? 'chip on' : 'chip'} hoverClass="chip-press" onClick={onClick}>
      {children}
    </View>
  );
}

export function Stamp({ scene, dim }: { scene: string | null; dim?: boolean }) {
  return <Text className={dim ? 'stamp dim' : 'stamp'}>{(scene && STAMPS[scene]) || '聊'}</Text>;
}

/** 马哥批注 */
export function Note({ mood = 'guide', children }: { mood?: keyof typeof FACES; children: ReactNode }) {
  return (
    <View className="note">
      <Mage mood={mood} />
      <View className="note-text">{children}</View>
    </View>
  );
}

/** 拇指够得着的底部操作条 */
export function Dock({ children }: { children: ReactNode }) {
  return (
    <>
      <View className="dock-space" />
      <View className="dock">{children}</View>
    </>
  );
}
