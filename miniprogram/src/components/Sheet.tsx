import { Textarea, View } from '@tarojs/components';
import Taro from '@tarojs/taro';
import { useState, type ReactNode } from 'react';
import { pasteInto } from '../lib/clipboard';
import { MAX_INPUT } from '../lib/threads';
import { Btn } from './ui';

export function Sheet({ title, lift = 0, onClose, children }: {
  title: string;
  /** 键盘高度，单位是真实像素 */
  lift?: number;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <View className="sheet-wrap">
      <View className="sheet-mask" catchMove onClick={onClose} />
      <View className="sheet" catchMove style={lift ? { bottom: lift + 'px', paddingBottom: Taro.pxTransform(12) } : {}}>
        <View className="sheet-head">
          <View className="sheet-title">{title}</View>
          <View className="sheet-close" onClick={onClose}>关闭</View>
        </View>
        {children}
      </View>
    </View>
  );
}

/** 写字都在底部弹层里完成，自己跟着键盘走 */
export function EditSheet({ title, initial = '', placeholder, submitLabel, canPaste, allowEmpty, onSubmit, onClose }: {
  title: string;
  initial?: string;
  placeholder: string;
  submitLabel: string;
  canPaste?: boolean;
  allowEmpty?: boolean;
  onSubmit: (text: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(initial);
  const [lift, setLift] = useState(0);
  return (
    <Sheet title={title} lift={lift} onClose={onClose}>
      <Textarea
        className="field sheet-field"
        value={text}
        placeholder={placeholder}
        placeholderClass="placeholder"
        maxlength={MAX_INPUT}
        focus={!canPaste}
        fixed
        adjustPosition={false}
        showConfirmBar={false}
        disableDefaultPadding
        onInput={(e) => setText(e.detail.value)}
        onKeyboardHeightChange={(e) => setLift(e.detail.height)}
        onBlur={() => setLift(0)}
      />
      <View className="row">
        {canPaste && (
          <Btn onClick={async () => setText(await pasteInto(text))}>粘贴</Btn>
        )}
        <Btn kind="primary" disabled={!allowEmpty && !text.trim()} onClick={() => onSubmit(text.trim())}>
          {submitLabel}
        </Btn>
      </View>
    </Sheet>
  );
}
