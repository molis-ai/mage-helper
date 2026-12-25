import Taro from '@tarojs/taro';
import guide from '../assets/mage/guide.jpg';

export type CardText = { sit: string; think: string; sol: string };

let passed: CardText = { sit: '', think: '', sol: '' };
export const passToCard = (card: CardText) => { passed = card; };
export const takeCard = () => passed;

const W = 680;
const PAD = 36;
const FONT = '"PingFang SC", "HarmonyOS Sans SC", "Noto Sans SC", sans-serif';

type Ctx = CanvasRenderingContext2D;
type Block = { label: string; lines: string[]; size: number; weight: number; paper: boolean; top: number; height: number };

function wrap(ctx: Ctx, text: string, width: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.trim().split('\n')) {
    let line = '';
    for (const char of paragraph) {
      if (line && ctx.measureText(line + char).width > width) {
        // 标点不放行首
        if (/[，。！？、；：」）]/.test(char)) {
          out.push(line + char);
          line = '';
          continue;
        }
        out.push(line);
        line = '';
      }
      line += char;
    }
    if (line || !paragraph) out.push(line);
  }
  return out;
}

function layout(ctx: Ctx, card: CardText): { blocks: Block[]; height: number } {
  const wanted = [
    { label: '情景', text: card.sit, size: 28, weight: 500, paper: false },
    { label: '思路', text: card.think, size: 28, weight: 500, paper: false },
    { label: '这么回', text: card.sol, size: 34, weight: 700, paper: true },
  ].filter((b) => b.text.trim());
  let top = 150;
  const blocks = wanted.map((b) => {
    ctx.font = `${b.weight} ${b.size}px ${FONT}`;
    const inner = W - PAD * 2 - (b.paper ? 56 : 0);
    const lines = wrap(ctx, b.text, inner);
    const height = 42 + lines.length * Math.round(b.size * 1.6) + (b.paper ? 52 : 0);
    const block = { ...b, lines, top, height };
    top += height + 30;
    return block;
  });
  return { blocks, height: top + 54 };
}

function paint(node: HTMLCanvasElement, face: CanvasImageSource, card: CardText): HTMLCanvasElement {
  const ctx = node.getContext('2d') as Ctx;
  const { blocks, height } = layout(ctx, card);
  // 部分安卓机的画布单边上限是 4096
  const scale = Math.min(2, 4096 / height);
  node.width = W * scale;
  node.height = height * scale;
  ctx.scale(scale, scale);
  ctx.textBaseline = 'top';

  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0, 0, W, height);
  ctx.strokeStyle = '#1c1410';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, W - 4, height - 4);

  ctx.save();
  ctx.beginPath();
  ctx.arc(PAD + 38, 74, 38, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(face, PAD, 36, 76, 76);
  ctx.restore();
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(PAD + 38, 74, 38, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#1c1410';
  ctx.font = `800 30px ${FONT}`;
  ctx.fillText('马哥的馊主意', PAD + 96, 58);

  for (const b of blocks) {
    const x = b.paper ? PAD + 28 : PAD;
    let y = b.top;
    if (b.paper) {
      ctx.fillStyle = '#ffe27a';
      ctx.fillRect(PAD, y, W - PAD * 2, b.height);
      y += 26;
    }
    ctx.fillStyle = '#80542a';
    ctx.font = `800 21px ${FONT}`;
    ctx.fillText(b.label, x, y);
    ctx.fillStyle = '#1c1410';
    ctx.font = `${b.weight} ${b.size}px ${FONT}`;
    b.lines.forEach((line, i) => ctx.fillText(line, x, y + 40 + i * Math.round(b.size * 1.6)));
  }

  ctx.fillStyle = '#675640';
  ctx.font = `600 20px ${FONT}`;
  ctx.fillText('Molis AI 出品', PAD, height - 58);
  return node;
}

function load(image: HTMLImageElement, src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('头像没加载出来'));
    image.src = src;
  });
}

/** 画好后返回可以直接放进 Image 的地址。预览看到的就是最后存下来的那张。 */
export async function drawCard(card: CardText): Promise<string> {
  if (process.env.TARO_ENV === 'h5') {
    return paint(document.createElement('canvas'), await load(new window.Image(), guide), card).toDataURL('image/png');
  }
  await new Promise<void>((ready) => Taro.nextTick(() => ready()));
  const node = await new Promise<HTMLCanvasElement>((resolve, reject) => {
    Taro.createSelectorQuery().select('#card').fields({ node: true }, () => undefined).exec((res) => {
      if (res[0]?.node) resolve(res[0].node);
      else reject(new Error('画布没准备好'));
    });
  });
  const canvas = node as unknown as Taro.Canvas;
  const face = await load(canvas.createImage() as unknown as HTMLImageElement, guide);
  const { width, height } = paint(node, face, card);
  const { tempFilePath } = await Taro.canvasToTempFilePath({
    canvas, x: 0, y: 0, width, height, destWidth: width, destHeight: height, fileType: 'png',
  });
  return tempFilePath;
}
