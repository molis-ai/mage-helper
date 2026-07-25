import type { Person, PersonRelationView } from '../lib/types';
import {
  buildRelationGraphLayout,
  type GraphEdgeGeom,
  type GraphNode,
} from '../lib/relationGraphLayout';
import { Btn } from './ui';

type Props = {
  persons: Person[];
  relations: PersonRelationView[];
  filterPersonId: string;
  focusPersonId?: string;
  selectedEdgeId: string | null;
  acting?: boolean;
  onSelectEdge: (id: string | null) => void;
  onOpenPerson: (id: string) => void;
  onDeleteEdge: (id: string) => void;
};

function NodeBubble({
  node,
  focused,
  filtered,
  onOpen,
}: {
  node: GraphNode;
  focused: boolean;
  filtered: boolean;
  onOpen: () => void;
}) {
  const active = focused || filtered;
  return (
    <g
      className={`rel-node-g ${active ? 'is-active' : ''}`}
      transform={`translate(${node.x}, ${node.y})`}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      style={{ cursor: 'pointer' }}
      data-testid="rel-node"
      data-person-id={node.id}
    >
      <circle className="rel-node-halo" r={node.r + 6} />
      <circle className={`rel-node-disk ${active ? 'active' : ''}`} r={node.r} />
      <text className="rel-node-name" textAnchor="middle" y={4}>
        {node.shortName}
      </text>
      {node.roleHint ? (
        <text className="rel-node-role" textAnchor="middle" y={node.r + 16}>
          {node.roleHint.length > 6 ? node.roleHint.slice(0, 5) + '…' : node.roleHint}
        </text>
      ) : null}
      <title>
        {node.name}
        {node.roleHint ? ` · ${node.roleHint}` : ''}
      </title>
    </g>
  );
}

function EdgeStroke({
  edge,
  selected,
  onSelect,
  onOpenFrom,
}: {
  edge: GraphEdgeGeom;
  selected: boolean;
  onSelect: () => void;
  onOpenFrom: () => void;
}) {
  return (
    <g
      className={`rel-edge-g ${selected ? 'is-selected' : ''}`}
      data-testid="rel-edge"
      data-edge-id={edge.id}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onOpenFrom();
      }}
      style={{ cursor: 'pointer' }}
    >
      <path d={edge.d} className="rel-edge-hit" />
      <path d={edge.d} className="rel-edge-path" markerEnd="url(#rel-arrow-hi)" />
      <title>
        {edge.fromName} → {edge.toName} · {edge.kind}
        {edge.note ? `（${edge.note}）` : ''}
        {'\n'}单击选中 · 双击打开起点详情
      </title>
    </g>
  );
}

/** 标签单独一层画在节点之上，避免被圆盘挡住 */
function EdgeLabel({ edge, selected }: { edge: GraphEdgeGeom; selected: boolean }) {
  const kind = edge.kind || '相关';
  const label = kind.length > 6 ? kind.slice(0, 5) + '…' : kind;
  return (
    <g
      className={`rel-edge-label-g ${selected ? 'is-selected' : ''}`}
      transform={`translate(${edge.labelX}, ${edge.labelY})`}
      pointerEvents="none"
    >
      <rect
        className="rel-edge-label-bg"
        x={-Math.max(18, label.length * 7)}
        y={-11}
        width={Math.max(36, label.length * 14)}
        height={20}
        rx={8}
      />
      <text className="rel-edge-label-text" textAnchor="middle" y={4}>
        {label}
      </text>
    </g>
  );
}

export function RelationGraphView({
  persons,
  relations,
  filterPersonId,
  focusPersonId,
  selectedEdgeId,
  acting,
  onSelectEdge,
  onOpenPerson,
  onDeleteEdge,
}: Props) {
  const layout = buildRelationGraphLayout(
    persons.map((p) => ({ id: p.id, name: p.name, roleHint: p.roleHint })),
    relations.map((v) => ({
      id: v.relation.id,
      fromId: v.relation.fromId,
      toId: v.relation.toId,
      kind: v.relation.kind,
      note: v.relation.note,
      fromName: v.fromName,
      toName: v.toName,
    })),
    { filterPersonId, focusPersonId },
  );

  const selected = layout.edges.find((e) => e.id === selectedEdgeId) || null;

  return (
    <div className="relation-graph-view" data-testid="relation-graph-view">
      <div className="relation-graph-legend" data-testid="relation-graph-legend">
        <span className="rel-legend-item">
          <span className="rel-legend-swatch node" /> 人物
        </span>
        <span className="rel-legend-item">
          <span className="rel-legend-swatch edge" /> 有向关系（A → B）
        </span>
        <span className="rel-legend-item muted">点节点同步详情（不关全图）· 边表可滚</span>
      </div>

      <div className="relation-graph-body scroll-hidden">
        {layout.nodes.length === 0 ? (
          <p className="muted" style={{ fontWeight: 600 }}>
            暂无人物。
          </p>
        ) : layout.edges.length === 0 && !filterPersonId ? (
          <div className="relation-graph-empty">
            <svg
              className="relation-graph-svg relation-graph-svg-empty"
              viewBox={`0 0 ${layout.width} ${Math.min(layout.height, 200)}`}
              role="img"
              aria-label="空关系图"
            >
              <defs>
                <marker
                  id="rel-arrow-hi"
                  markerWidth="10"
                  markerHeight="10"
                  refX="8"
                  refY="3"
                  orient="auto"
                >
                  <path d="M0,0 L8,3 L0,6 Z" className="rel-arrow" />
                </marker>
              </defs>
              {layout.nodes.slice(0, 6).map((n) => (
                <NodeBubble
                  key={n.id}
                  node={n}
                  focused={n.id === focusPersonId}
                  filtered={n.id === filterPersonId}
                  onOpen={() => onOpenPerson(n.id)}
                />
              ))}
            </svg>
            <p className="muted small" style={{ fontWeight: 600, textAlign: 'center' }}>
              节点已就绪，还没有关系边。在人物详情添加，或让拆局 LLM 写入。
            </p>
          </div>
        ) : layout.edges.length === 0 ? (
          <p className="muted small" style={{ fontWeight: 600 }}>
            该人物暂无关系边。可在详情里添加。
          </p>
        ) : (
          <div className="relation-graph-svg-wrap">
            <svg
              className="relation-graph-svg"
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              role="img"
              aria-label="人物关系示意图"
              data-testid="relation-graph-svg"
            >
              <defs>
                <marker
                  id="rel-arrow-hi"
                  markerWidth="10"
                  markerHeight="10"
                  refX="9"
                  refY="3.5"
                  orient="auto"
                  markerUnits="strokeWidth"
                >
                  <path d="M0,0 L9,3.5 L0,7 Z" className="rel-arrow" />
                </marker>
                <filter id="rel-soft" x="-20%" y="-20%" width="140%" height="140%">
                  <feDropShadow dx="0" dy="1" stdDeviation="1.2" floodOpacity="0.12" />
                </filter>
              </defs>

              <g className="rel-edges-layer">
                {layout.edges.map((e) => (
                  <EdgeStroke
                    key={e.id}
                    edge={e}
                    selected={e.id === selectedEdgeId}
                    onSelect={() => onSelectEdge(e.id === selectedEdgeId ? null : e.id)}
                    onOpenFrom={() => onOpenPerson(e.fromId)}
                  />
                ))}
              </g>
              <g className="rel-nodes-layer">
                {layout.nodes.map((n) => (
                  <NodeBubble
                    key={n.id}
                    node={n}
                    focused={n.id === focusPersonId}
                    filtered={n.id === filterPersonId}
                    onOpen={() => onOpenPerson(n.id)}
                  />
                ))}
              </g>
              <g className="rel-labels-layer">
                {layout.edges.map((e) => (
                  <EdgeLabel
                    key={`lbl-${e.id}`}
                    edge={e}
                    selected={e.id === selectedEdgeId}
                  />
                ))}
              </g>
            </svg>
          </div>
        )}

        {layout.edges.length > 0 && (
          <div className="relation-edge-list-scroll scroll-hidden" data-testid="relation-edge-list-scroll">
            <ul className="relation-edge-list relation-edge-list-rich" data-testid="relation-edge-list">
              {layout.edges.map((e) => (
                <li
                  key={e.id}
                  className={selectedEdgeId === e.id ? 'is-selected' : ''}
                  onClick={() => onSelectEdge(e.id)}
                >
                  <button
                    type="button"
                    className="rel-edge-list-main"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onSelectEdge(e.id);
                    }}
                  >
                    <span className="rel-edge-list-names">
                      <b>{e.fromName}</b>
                      <span className="rel-edge-arrow" aria-hidden>
                        →
                      </span>
                      <b>{e.toName}</b>
                    </span>
                    <span className="rel-edge-list-kind">{e.kind}</span>
                    {e.note ? (
                      <span className="muted small rel-edge-list-note">{e.note}</span>
                    ) : null}
                  </button>
                  <div className="rel-edge-list-actions">
                    <Btn
                      size="sm"
                      variant="ghost"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onOpenPerson(e.fromId);
                      }}
                    >
                      起点
                    </Btn>
                    <Btn
                      size="sm"
                      variant="ghost"
                      disabled={acting}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onDeleteEdge(e.id);
                      }}
                    >
                      删除
                    </Btn>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {selected && (
        <div className="relation-selection-bar" data-testid="relation-selection-bar">
          <span>
            已选：<b>{selected.fromName}</b> → <b>{selected.toName}</b> · {selected.kind}
            <span className="muted small" style={{ marginLeft: 8, fontWeight: 600 }}>
              （详情已在背后同步，全图保持打开）
            </span>
          </span>
          <Btn size="sm" variant="primary" onClick={() => onOpenPerson(selected.fromId)}>
            高亮起点
          </Btn>
        </div>
      )}
    </div>
  );
}
