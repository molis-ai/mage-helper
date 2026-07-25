/**
 * 人物关系图纯布局：节点坐标、边从圆边出入、标签偏移、双向边分叉。
 * 无重型图库；供 RelationGraphView 与单测共用。
 */

export type GraphPerson = { id: string; name: string; roleHint?: string };
export type GraphEdgeIn = {
  id: string;
  fromId: string;
  toId: string;
  kind: string;
  note?: string;
  fromName?: string;
  toName?: string;
};

export type GraphNode = {
  id: string;
  name: string;
  shortName: string;
  roleHint: string;
  x: number;
  y: number;
  r: number;
};

export type GraphEdgeGeom = {
  id: string;
  fromId: string;
  toId: string;
  kind: string;
  note: string;
  fromName: string;
  toName: string;
  /** 边路径（从源圆边到目标圆边） */
  d: string;
  /** 标签锚点 */
  labelX: number;
  labelY: number;
  /** 箭头方向角（度）供 marker */
  angleDeg: number;
  /** 贝塞尔控制点 / 直线中点（测试分叉用） */
  ctrlX: number;
  ctrlY: number;
};

export type GraphLayout = {
  width: number;
  height: number;
  nodes: GraphNode[];
  edges: GraphEdgeGeom[];
  nodeById: Record<string, GraphNode>;
};

const NODE_R = 32;
const PAD = 56;

export function shortPersonName(name: string, max = 5): string {
  const t = name.trim();
  if (!t) return '?';
  const chars = [...t];
  if (chars.length <= max) return t;
  return chars.slice(0, max - 1).join('') + '…';
}

/** 从圆心沿方向偏移到圆周上的点 */
export function pointOnCircle(
  cx: number,
  cy: number,
  r: number,
  tx: number,
  ty: number,
): { x: number; y: number } {
  const dx = tx - cx;
  const dy = ty - cy;
  const len = Math.hypot(dx, dy) || 1;
  return { x: cx + (dx / len) * r, y: cy + (dy / len) * r };
}

/**
 * 节点布局：1 点居中；2 点左右；3+ 优先环状，过多时用网格。
 */
export function layoutNodes(
  persons: GraphPerson[],
  opts?: { maxNodes?: number; width?: number; height?: number; r?: number },
): GraphNode[] {
  const maxNodes = opts?.maxNodes ?? 16;
  const r = opts?.r ?? NODE_R;
  const list = persons.slice(0, maxNodes);
  const n = list.length;
  if (n === 0) return [];

  const width = opts?.width ?? Math.max(420, Math.min(720, 120 + n * 72));
  const height =
    opts?.height ??
    (n <= 2 ? 220 : n <= 6 ? 320 : n <= 10 ? 400 : 480);

  const cx = width / 2;
  const cy = height / 2;

  if (n === 1) {
    return [
      {
        id: list[0].id,
        name: list[0].name,
        shortName: shortPersonName(list[0].name),
        roleHint: list[0].roleHint || '',
        x: cx,
        y: cy,
        r,
      },
    ];
  }

  if (n === 2) {
    const gap = Math.min(160, width * 0.28);
    return list.map((p, i) => ({
      id: p.id,
      name: p.name,
      shortName: shortPersonName(p.name),
      roleHint: p.roleHint || '',
      x: cx + (i === 0 ? -gap : gap),
      y: cy,
      r,
    }));
  }

  // 环状：半径随人数增大，避免标签挤在一起
  const ringR = Math.min(width, height) * 0.5 - PAD - r;
  const radius = Math.max(90, ringR);

  return list.map((p, i) => {
    // 从上方开始顺时针，略旋转避免边垂直叠字
    const ang = -Math.PI / 2 + (i / n) * Math.PI * 2 + 0.08;
    return {
      id: p.id,
      name: p.name,
      shortName: shortPersonName(p.name),
      roleHint: p.roleHint || '',
      x: cx + Math.cos(ang) * radius,
      y: cy + Math.sin(ang) * radius,
      r,
    };
  });
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}||${b}` : `${b}||${a}`;
}

/**
 * 边几何：从源圆周到目标圆周；双向边用对称曲线分叉；标签垂直偏移。
 */
export function layoutEdges(
  edges: GraphEdgeIn[],
  nodeById: Record<string, GraphNode>,
  opts?: { maxEdges?: number },
): GraphEdgeGeom[] {
  const maxEdges = opts?.maxEdges ?? 32;
  const list = edges.slice(0, maxEdges);

  // 统计无序对上有几条边（用于双向分叉）
  const pairCount = new Map<string, number>();
  const pairIndex = new Map<string, number>();
  for (const e of list) {
    if (!nodeById[e.fromId] || !nodeById[e.toId]) continue;
    const k = pairKey(e.fromId, e.toId);
    pairCount.set(k, (pairCount.get(k) || 0) + 1);
  }

  const out: GraphEdgeGeom[] = [];
  for (const e of list) {
    const a = nodeById[e.fromId];
    const b = nodeById[e.toId];
    if (!a || !b) continue;

    const k = pairKey(e.fromId, e.toId);
    const total = pairCount.get(k) || 1;
    const idx = pairIndex.get(k) || 0;
    pairIndex.set(k, idx + 1);

    // 分叉：单边直线；多边用二次贝塞尔。偏移在「无序对」空间计算，
    // 避免 A→B / B→A 各自用方向法线导致 midBias 反向抵消、曲线重合。
    const midBias = total === 1 ? 0 : (idx - (total - 1) / 2) * 28;
    const lo = a.id < b.id ? a : b;
    const hi = a.id < b.id ? b : a;
    const dx = hi.x - lo.x;
    const dy = hi.y - lo.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;

    // 控制点在几何中点 + 稳定法线 * midBias（与边方向无关）
    const mx = (a.x + b.x) / 2 + nx * midBias;
    const my = (a.y + b.y) / 2 + ny * midBias;

    // 出边/入边：落到圆周，避免箭头穿心
    const start = pointOnCircle(
      a.x,
      a.y,
      a.r + 2,
      Math.abs(midBias) < 0.5 ? b.x : mx,
      Math.abs(midBias) < 0.5 ? b.y : my,
    );
    const end = pointOnCircle(
      b.x,
      b.y,
      b.r + 6,
      Math.abs(midBias) < 0.5 ? a.x : mx,
      Math.abs(midBias) < 0.5 ? a.y : my,
    );

    let d: string;
    if (Math.abs(midBias) < 0.5) {
      d = `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} L ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
    } else {
      d = `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
    }

    // 标签：二次贝塞尔 t=0.5 点，再沿稳定法线外推（同向 midBias 侧）
    const t = 0.5;
    const qx =
      Math.abs(midBias) < 0.5
        ? (start.x + end.x) / 2
        : (1 - t) * (1 - t) * start.x + 2 * (1 - t) * t * mx + t * t * end.x;
    const qy =
      Math.abs(midBias) < 0.5
        ? (start.y + end.y) / 2
        : (1 - t) * (1 - t) * start.y + 2 * (1 - t) * t * my + t * t * end.y;
    const labelPush = Math.abs(midBias) < 0.5 ? 14 : 12 + Math.abs(midBias) * 0.15;
    const side = Math.abs(midBias) < 0.5 ? 1 : Math.sign(midBias);
    const lx = qx + nx * labelPush * side;
    const ly = qy + ny * labelPush * side;

    const angleDeg =
      (Math.atan2(
        end.y - (Math.abs(midBias) < 0.5 ? start.y : my),
        end.x - (Math.abs(midBias) < 0.5 ? start.x : mx),
      ) *
        180) /
      Math.PI;

    out.push({
      id: e.id,
      fromId: e.fromId,
      toId: e.toId,
      kind: e.kind || '相关',
      note: e.note || '',
      fromName: e.fromName || a.name,
      toName: e.toName || b.name,
      d,
      labelX: lx,
      labelY: ly,
      angleDeg,
      /** 控制点（直线边为中点）便于测试分叉 */
      ctrlX: mx,
      ctrlY: my,
    });
  }
  return out;
}

export function buildRelationGraphLayout(
  persons: GraphPerson[],
  edges: GraphEdgeIn[],
  opts?: {
    filterPersonId?: string | null;
    focusPersonId?: string | null;
    maxNodes?: number;
    maxEdges?: number;
  },
): GraphLayout {
  const filterId = opts?.filterPersonId?.trim() || '';
  let edgeList = edges;
  if (filterId) {
    edgeList = edges.filter((e) => e.fromId === filterId || e.toId === filterId);
  }

  const involved = new Set<string>();
  edgeList.forEach((e) => {
    involved.add(e.fromId);
    involved.add(e.toId);
  });
  if (filterId) involved.add(filterId);
  // 无边时仍展示过滤人物或全部（上限）
  let people = filterId
    ? persons.filter((p) => involved.has(p.id) || p.id === filterId)
    : persons.filter((p) => involved.has(p.id));
  if (people.length === 0) {
    people = filterId ? persons.filter((p) => p.id === filterId) : persons.slice(0, 8);
  }
  // 有边时若某些人无边不画；全图无过滤时也可展示所有人（更直观）
  if (!filterId && people.length < persons.length && persons.length <= 12) {
    people = persons.slice(0, 12);
  }

  const n = Math.min(people.length, opts?.maxNodes ?? 16);
  const width = Math.max(480, Math.min(760, 160 + n * 56));
  const height = n <= 2 ? 240 : n <= 6 ? 340 : n <= 10 ? 420 : 500;

  const nodes = layoutNodes(people, { maxNodes: opts?.maxNodes, width, height });
  const nodeById: Record<string, GraphNode> = {};
  nodes.forEach((nd) => {
    nodeById[nd.id] = nd;
  });
  const edgeGeom = layoutEdges(edgeList, nodeById, { maxEdges: opts?.maxEdges });

  return { width, height, nodes, edges: edgeGeom, nodeById };
}

/** 单测/断言：边端点不在圆心 */
export function edgeEndpointsOffCenter(edge: GraphEdgeGeom, nodes: GraphNode[]): boolean {
  const a = nodes.find((n) => n.id === edge.fromId);
  const b = nodes.find((n) => n.id === edge.toId);
  if (!a || !b) return false;
  // 解析 path 起点终点
  const m = edge.d.match(
    /M\s+([\d.-]+)\s+([\d.-]+).*(?:L|Q[\d.\s-]+)\s+([\d.-]+)\s+([\d.-]+)\s*$/,
  );
  if (!m) return false;
  const sx = parseFloat(m[1]);
  const sy = parseFloat(m[2]);
  const ex = parseFloat(m[3]);
  const ey = parseFloat(m[4]);
  const dStart = Math.hypot(sx - a.x, sy - a.y);
  const dEnd = Math.hypot(ex - b.x, ey - b.y);
  // 应落在圆周附近（半径±4）
  return Math.abs(dStart - a.r) < 8 && Math.abs(dEnd - b.r) < 12;
}
