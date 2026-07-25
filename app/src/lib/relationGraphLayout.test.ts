/**
 * 关系图布局单测 — scripts/check-relation-graph.mjs 用 tsx 执行。
 */
import {
  buildRelationGraphLayout,
  edgeEndpointsOffCenter,
  layoutEdges,
  layoutNodes,
  pointOnCircle,
  shortPersonName,
} from './relationGraphLayout.ts';

export function runRelationGraphLayoutTests(): string[] {
  const errors: string[] = [];
  const assert = (cond: boolean, msg: string) => {
    if (!cond) errors.push(msg);
  };

  assert(shortPersonName('刘总') === '刘总', 'short name keep short');
  assert(shortPersonName('特别长的人名某某').endsWith('…'), 'short name ellipsis');

  const p = pointOnCircle(0, 0, 10, 100, 0);
  assert(Math.abs(p.x - 10) < 0.01 && Math.abs(p.y) < 0.01, 'pointOnCircle right');

  const two = layoutNodes(
    [
      { id: 'a', name: '甲' },
      { id: 'b', name: '乙' },
    ],
    { width: 400, height: 200 },
  );
  assert(two.length === 2, 'two nodes');
  assert(two[0].x < two[1].x, 'two nodes left-right');

  const ring = layoutNodes(
    [
      { id: '1', name: '一' },
      { id: '2', name: '二' },
      { id: '3', name: '三' },
      { id: '4', name: '四' },
    ],
    { width: 500, height: 400 },
  );
  assert(ring.length === 4, 'ring 4');
  const cx = 250;
  const cy = 200;
  const dist = ring.map((n) => Math.hypot(n.x - cx, n.y - cy));
  const avg = dist.reduce((s, d) => s + d, 0) / dist.length;
  assert(dist.every((d) => Math.abs(d - avg) < 2), 'ring equal radius');

  const map: Record<string, (typeof two)[0]> = {};
  two.forEach((n) => {
    map[n.id] = n;
  });
  const edges = layoutEdges(
    [
      { id: 'e1', fromId: 'a', toId: 'b', kind: '汇报' },
      { id: 'e2', fromId: 'b', toId: 'a', kind: '下属' },
    ],
    map,
  );
  assert(edges.length === 2, 'bidirectional edges');
  assert(edges[0].d !== edges[1].d, 'bidirectional path strings differ');
  // 几何：控制点必须分叉（无序对稳定法线，不会抵消）
  const ctrlDist = Math.hypot(
    edges[0].ctrlX - edges[1].ctrlX,
    edges[0].ctrlY - edges[1].ctrlY,
  );
  assert(ctrlDist > 20, `ctrl points must diverge, got ${ctrlDist.toFixed(2)}`);
  const labelDist = Math.hypot(
    edges[0].labelX - edges[1].labelX,
    edges[0].labelY - edges[1].labelY,
  );
  assert(labelDist > 16, `labels must separate, got ${labelDist.toFixed(2)}`);
  assert(edgeEndpointsOffCenter(edges[0], two), 'edge 0 off center');
  assert(edgeEndpointsOffCenter(edges[1], two), 'edge 1 off center');

  for (const e of edges) {
    const m = e.d.match(/M\s+([\d.-]+)\s+([\d.-]+)/);
    assert(!!m, 'path has M');
    if (m) {
      const sx = parseFloat(m[1]);
      const sy = parseFloat(m[2]);
      const a = map[e.fromId];
      assert(Math.hypot(sx - a.x, sy - a.y) > a.r * 0.5, 'start not at center');
    }
  }

  const full = buildRelationGraphLayout(
    [
      { id: 'p1', name: '刘总', roleHint: '老板' },
      { id: 'p2', name: '我', roleHint: 'IC' },
      { id: 'p3', name: '张伟' },
    ],
    [
      {
        id: 'r1',
        fromId: 'p2',
        toId: 'p1',
        kind: '汇报',
        fromName: '我',
        toName: '刘总',
      },
    ],
    { filterPersonId: 'p2' },
  );
  assert(full.nodes.length >= 2, 'filter keeps involved nodes');
  assert(full.edges.length === 1, 'filter edges');
  assert(full.edges[0].kind === '汇报', 'edge kind');

  // 全图无过滤（空字符串）应可包含更多节点
  const all = buildRelationGraphLayout(
    [
      { id: 'p1', name: '刘总' },
      { id: 'p2', name: '我' },
      { id: 'p3', name: '张伟' },
    ],
    [
      {
        id: 'r1',
        fromId: 'p2',
        toId: 'p1',
        kind: '汇报',
      },
    ],
    { filterPersonId: '' },
  );
  assert(all.nodes.length >= 2, 'full graph has nodes');

  return errors;
}
