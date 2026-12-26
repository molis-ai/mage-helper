/** 估算一段话占几行。中文算一个字宽，英文数字算 0.56。 */
export function countLines(text: string, perLine: number): number {
  return text.split('\n').reduce((sum, line) => {
    let width = 0;
    for (const char of line) width += /[\u0000-\u00ff]/.test(char) ? 0.56 : 1;
    return sum + Math.max(1, Math.ceil(width / perLine));
  }, 0);
}
