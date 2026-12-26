import type { Entity } from '@koota/core';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useId, useMemo, useReducer, useRef, useState } from 'react';
import { Canvas } from '../ui/canvas';
import { cx } from '../ui/cx';
import {
  layoutGraph,
  type LayoutEdgeInput,
  type LayoutNodeInput,
  type NodeBox,
  useGraphLayout,
} from '../ui/graph-layout';
import { useTween } from '../ui/use-tween';
import styles from './graph-canvas.module.css';

export type CanvasNodeVariant = 'single' | 'group';

export interface CanvasNode {
  id: string;
  variant: CanvasNodeVariant;
  /** Text inside the circle: the entity id for a single, the count for a group. */
  label: string;
  /** Group size; drives the radius. */
  count?: number;
  /** Hover card heading. */
  title: string;
  /** Hover card body, e.g. the trait list. */
  detail?: string;
  /** Hovering the node highlights this entity in the world. */
  entity?: Entity;
  /** Singled out by the user. */
  pinned?: boolean;
  /** Set by the canvas on nodes that just disappeared and are lingering. */
  ghost?: boolean;
}

export interface CanvasEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  count: number;
  /** Set by the canvas on edges that just disappeared and are lingering. */
  ghost?: boolean;
}

interface GraphCanvasProps {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  /** Bump to re-fit the viewport, e.g. from a toolbar button. */
  fitSignal?: number;
  /** The node to show as hovered while the mouse is on none. */
  pointedId?: string;
  /** The node with its page or list beside the drawing. */
  pickedId?: string;
  onNodeClick?: (node: CanvasNode, element: Element) => void;
  onNodeHover?: (node: CanvasNode | null) => void;
  /** Shown when there are no nodes. */
  children?: ReactNode;
}

/* Sizing ------------------------------------------------------------------------------------- */

const LABEL_CHAR_W = 4.7; // glyph width of the 8px edge label font
const BASE_R = 12;
/** Extra radius per doubling of the group size, so a bigger group reads as a bigger node. */
const SIZE_STEP = 3;
const MAX_SIZE_LEVEL = 5;
/** How long a vanished node or edge stays as a ghost before the structure actually changes. */
const LINGER_MS = 2500;

interface MeasuredNode {
  node: CanvasNode;
  radius: number;
}

function sizeLevel(count: number | undefined): number {
  if (count === undefined || count < 2) return 0;
  return Math.min(MAX_SIZE_LEVEL, Math.round(Math.log2(count)));
}

function measure(node: CanvasNode): MeasuredNode {
  return { node, radius: BASE_R + sizeLevel(node.count) * SIZE_STEP };
}

function edgeText(edge: CanvasEdge): string {
  return edge.count > 1 && !edge.ghost ? `${edge.label} ×${edge.count}` : edge.label;
}

/* Lingering ---------------------------------------------------------------------------------- */

/**
 * Keeps items that just left the list around as ghosts for a grace period. Short-lived
 * entities (bullets, particles) otherwise add and remove whole nodes several times a second,
 * and every one of those is a structural change that forces a new layout. Ghost edges only
 * draw while both of their endpoints are still on screen.
 */
function useLinger<T extends { id: string; ghost?: boolean }>(
  items: T[],
  ms: number,
  shouldLinger: (item: T) => boolean
): T[] {
  const seenRef = useRef(new Map<string, { item: T; expires: number }>());
  const [tick, rerender] = useReducer((n: number) => n + 1, 0);

  // The list is only new when its content is, so nothing animates while the graph stands still.
  const { result, nextExpiry } = useMemo(() => {
    const now = performance.now();
    const seen = seenRef.current;
    const live = new Set(items.map((item) => item.id));
    for (const item of items) {
      if (shouldLinger(item)) seen.set(item.id, { item, expires: Infinity });
    }

    const result = [...items];
    let nextExpiry = Infinity;
    for (const [id, entry] of seen) {
      if (live.has(id)) continue;
      if (entry.expires === Infinity) entry.expires = now + ms;
      if (entry.expires <= now) {
        seen.delete(id);
        continue;
      }
      result.push({ ...entry.item, ghost: true });
      nextExpiry = Math.min(nextExpiry, entry.expires);
    }
    return { result, nextExpiry };
    // The tick stands for the time that has passed, and the predicate never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, ms, tick]);

  useEffect(() => {
    if (nextExpiry === Infinity) return;
    const timeout = setTimeout(rerender, Math.max(0, nextExpiry - performance.now()) + 16);
    return () => clearTimeout(timeout);
  }, [nextExpiry]);

  return result;
}

/* Labels ------------------------------------------------------------------------------------- */

function lerpSlots(
  from: Map<string, number>,
  to: Map<string, number>,
  t: number
): Map<string, number> {
  const next = new Map<string, number>();
  for (const [id, slot] of to) {
    const prev = from.get(id);
    next.set(id, prev === undefined ? slot : prev + (slot - prev) * t);
  }
  return next;
}

/* Edge geometry ------------------------------------------------------------------------------ */

interface EdgeCurve {
  d: string;
  /** Point on the curve at t in [0, 1]; a self loop always answers with its label spot. */
  at: (t: number) => { x: number; y: number };
}

function cubicAt(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  t: number
): { x: number; y: number } {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return { x: a * x0 + b * x1 + c * x2 + d * x3, y: a * y0 + b * y1 + c * y2 + d * y3 };
}

function edgeCurve(s: NodeBox, t: NodeBox, offset: number, selfLoop: boolean): EdgeCurve {
  if (selfLoop) {
    const right = s.x + s.width / 2;
    const reach = 22 + Math.abs(offset) * 2;
    const y0 = s.y - s.height / 4;
    const y1 = s.y + s.height / 4;
    const label = { x: right + reach * 0.75 + 3, y: s.y };
    return {
      d: `M ${right} ${y0} C ${right + reach} ${y0 - 8}, ${right + reach} ${y1 + 8}, ${right} ${y1}`,
      at: () => label,
    };
  }

  // Flow is top to bottom; a back edge simply runs upward. Circles are anchored on their rim
  // along the line between centers so edges meet them at any angle.
  const dx = t.x - s.x;
  const dy = t.y - s.y;
  const dist = Math.hypot(dx, dy) || 1;
  const sx = s.x + (dx / dist) * (s.width / 2) + offset * 0.4;
  const sy = s.y + (dy / dist) * (s.height / 2);
  const ex = t.x - (dx / dist) * (t.width / 2) + offset * 0.4;
  const ey = t.y - (dy / dist) * (t.height / 2);
  const forward = ey >= sy;
  const reach = Math.max(Math.abs(ey - sy) * 0.5, 16);
  const c1y = forward ? sy + reach : sy - reach;
  const c2y = forward ? ey - reach : ey + reach;
  const c1x = sx + offset;
  const c2x = ex + offset;

  return {
    d: `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${ex} ${ey}`,
    at: (u) => cubicAt(sx, sy, c1x, c1y, c2x, c2y, ex, ey, u),
  };
}

/* Label placement ---------------------------------------------------------------------------- */

const LABEL_H = 12;
/** Candidate spots along an edge, tried in order; near the source first. */
const LABEL_SLOTS = [0.2, 0.34, 0.48, 0.62, 0.76, 0.1];
const EDGE_SAMPLES = 12;

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function pointInRect(p: { x: number; y: number }, r: Rect): boolean {
  return p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
}

function circleMeetsRect(c: NodeBox, r: Rect): boolean {
  const radius = c.width / 2;
  const nx = Math.max(r.x, Math.min(c.x, r.x + r.width));
  const ny = Math.max(r.y, Math.min(c.y, r.y + r.height));
  return Math.hypot(c.x - nx, c.y - ny) < radius;
}

/**
 * Picks where along each edge its label goes. Every label tries the slots in order and takes
 * the first one that touches no placed label, no other edge and no node; failing that, the
 * least crowded one. Decided on the settled layout so labels do not hop while nodes tween.
 */
function placeLabels(
  edges: CanvasEdge[],
  curves: Map<string, EdgeCurve>,
  nodes: NodeBox[],
  previous: Map<string, number>
): Map<string, number> {
  const samples = new Map<string, { x: number; y: number }[]>();
  for (const edge of edges) {
    const curve = curves.get(edge.id);
    if (!curve) continue;
    const points: { x: number; y: number }[] = [];
    for (let i = 0; i <= EDGE_SAMPLES; i++) points.push(curve.at(i / EDGE_SAMPLES));
    samples.set(edge.id, points);
  }

  const placed: Rect[] = [];
  const result = new Map<string, number>();

  for (const edge of edges) {
    const curve = curves.get(edge.id);
    if (!curve) continue;
    const width = edgeText(edge).length * LABEL_CHAR_W + 6;
    let best: { t: number; rect: Rect; score: number } | null = null;

    // A label that already has a clean spot keeps it; only a conflict makes it move.
    const kept = previous.get(edge.id);
    const slots = kept === undefined ? LABEL_SLOTS : [kept, ...LABEL_SLOTS.filter((t) => t !== kept)];

    for (const t of slots) {
      const c = curve.at(t);
      const rect = { x: c.x - width / 2, y: c.y - LABEL_H / 2, width, height: LABEL_H };
      let score = 0;
      for (const other of placed) if (rectsOverlap(rect, other)) score += 10;
      for (const [id, points] of samples) {
        if (id === edge.id) continue;
        for (const p of points) if (pointInRect(p, rect)) score += 1;
      }
      for (const node of nodes) if (circleMeetsRect(node, rect)) score += 5;
      if (best === null || score < best.score) best = { t, rect, score };
      if (score === 0) break;
    }

    if (best) {
      placed.push(best.rect);
      result.set(edge.id, best.t);
    }
  }

  return result;
}

/** Spread parallel edges between the same pair of nodes so they never overlap. */
function parallelOffsets(edges: CanvasEdge[]): Map<string, number> {
  const groups = new Map<string, CanvasEdge[]>();
  for (const edge of edges) {
    const key = [edge.source, edge.target].sort().join('|');
    let group = groups.get(key);
    if (!group) {
      group = [];
      groups.set(key, group);
    }
    group.push(edge);
  }
  const offsets = new Map<string, number>();
  for (const group of groups.values()) {
    group.forEach((edge, i) => offsets.set(edge.id, (i - (group.length - 1) / 2) * 12));
  }
  return offsets;
}

/* Component ---------------------------------------------------------------------------------- */

/**
 * Lays circles out top to bottom. Layout only re-runs when the structure changes, and every change
 * slides nodes to their new place instead of jumping.
 */
export function GraphCanvas({
  nodes: liveNodes,
  edges: liveEdges,
  fitSignal,
  pointedId,
  pickedId,
  onNodeClick,
  onNodeHover,
  children,
}: GraphCanvasProps) {
  // Groups stand for many entities and linger so churn underneath them never moves the layout.
  // Singles stand for one entity each, and their coming and going is information.
  const nodes = useLinger(liveNodes, LINGER_MS, (node) => node.variant === 'group');
  const edges = useLinger(liveEdges, LINGER_MS, () => true);
  const markerId = useId();
  const measured = useMemo(() => nodes.map(measure), [nodes]);
  const layoutNodes = useMemo<LayoutNodeInput[]>(
    () => measured.map((m) => ({ id: m.node.id, width: m.radius * 2, height: m.radius * 2 })),
    [measured]
  );
  const layoutEdges = useMemo<LayoutEdgeInput[]>(
    () =>
      edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        labelWidth: edgeText(edge).length * LABEL_CHAR_W + 8,
        labelHeight: 14,
      })),
    [edges]
  );
  const [layout, shownLayout] = useGraphLayout(layoutNodes, layoutEdges, layoutGraph);

  // Hover dims everything that does not touch the hovered node and shows its card.
  const [mouseId, setMouseId] = useState<string | null>(null);
  const hoveredId = mouseId ?? pointedId ?? null;
  const connected = useMemo(() => {
    if (hoveredId === null) return null;
    const set = new Set<string>([hoveredId]);
    for (const edge of edges) {
      if (edge.source === hoveredId) set.add(edge.target);
      else if (edge.target === hoveredId) set.add(edge.source);
    }
    return set;
  }, [hoveredId, edges]);

  const hoverNode = useCallback(
    (node: CanvasNode | null) => {
      setMouseId(node ? node.id : null);
      onNodeHover?.(node);
    },
    [onNodeHover]
  );

  const offsets = useMemo(() => parallelOffsets(edges), [edges]);
  const previousSlotsRef = useRef(new Map<string, number>());
  const labelSlots = useMemo(() => {
    const curves = new Map<string, EdgeCurve>();
    for (const edge of edges) {
      const s = layout.positions.get(edge.source);
      const t = layout.positions.get(edge.target);
      if (s && t) {
        curves.set(edge.id, edgeCurve(s, t, offsets.get(edge.id) ?? 0, edge.source === edge.target));
      }
    }
    const slots = placeLabels(
      edges,
      curves,
      [...layout.positions.values()],
      previousSlotsRef.current
    );
    previousSlotsRef.current = slots;
    return slots;
  }, [edges, layout, offsets]);
  // A label that does move slides along its edge rather than jumping.
  const shownSlots = useTween(labelSlots, lerpSlots);

  const boxFor = (id: string) => shownLayout.positions.get(id) ?? layout.positions.get(id);
  const hovered = hoveredId !== null ? measured.find((m) => m.node.id === hoveredId) : undefined;
  const hoveredBox = hovered ? boxFor(hovered.node.id) : undefined;

  return (
    <Canvas
      drawing={layout}
      fitSignal={fitSignal}
      empty={nodes.length === 0 && children}
      overlay={(view, size) => {
        if (!hovered || !hoveredBox) return null;
        const y = view.y + hoveredBox.y * view.scale;
        const isAbove = y > size.height / 2;
        const gap = (hovered.radius + 6) * view.scale;
        return (
          <div
            className={cx(styles.card, isAbove && styles.cardAbove)}
            style={{ left: view.x + hoveredBox.x * view.scale, top: isAbove ? y - gap : y + gap }}
          >
            <div className={styles.cardTitle}>{hovered.node.title}</div>
            {hovered.node.detail && <div className={styles.cardDetail}>{hovered.node.detail}</div>}
          </div>
        );
      }}
    >
      <defs>
        <marker
          id={markerId}
          viewBox="0 0 10 10"
          refX="10"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" className={styles.arrow} />
        </marker>
      </defs>

      <g>
        {edges.map((edge) => {
          const s = boxFor(edge.source);
          const t = boxFor(edge.target);
          if (!s || !t) return null;
          const curve = edgeCurve(s, t, offsets.get(edge.id) ?? 0, edge.source === edge.target);
          const label = curve.at(shownSlots.get(edge.id) ?? LABEL_SLOTS[0]);
          const dimmed = connected !== null && edge.source !== hoveredId && edge.target !== hoveredId;
          return (
            <g
              key={edge.id}
              className={cx(styles.edge, dimmed && styles.dimmed, edge.ghost && styles.ghost)}
            >
              <path d={curve.d} className={styles.edgePath} markerEnd={`url(#${markerId})`} />
              <text
                x={label.x}
                y={label.y}
                className={styles.edgeLabel}
                textAnchor="middle"
                dominantBaseline="central"
              >
                {edge.label}
                {edge.count > 1 && !edge.ghost && (
                  <tspan className={styles.edgeCount}> ×{edge.count}</tspan>
                )}
              </text>
            </g>
          );
        })}
      </g>

      <g>
        {measured.map((m) => {
          const box = boxFor(m.node.id);
          if (!box) return null;
          const dimmed = connected !== null && !connected.has(m.node.id);
          return (
            <g
              key={m.node.id}
              className={cx(
                styles.node,
                m.node.variant === 'group' ? styles.nodeGroup : styles.nodeSingle,
                m.node.id === pickedId && styles.picked,
                dimmed && styles.dimmed,
                m.node.ghost && styles.ghost
              )}
              style={{ transform: `translate(${box.x}px, ${box.y}px)` }}
              onClick={(e) => onNodeClick?.(m.node, e.currentTarget)}
              onMouseEnter={() => hoverNode(m.node)}
              onMouseLeave={() => hoverNode(null)}
            >
              {m.node.pinned && <circle r={m.radius + 3} className={styles.pinRing} />}
              <circle r={m.radius} className={styles.shape} />
              <text className={styles.nodeLabel} textAnchor="middle" dominantBaseline="central">
                {m.node.ghost && m.node.count !== undefined ? 0 : m.node.label}
              </text>
            </g>
          );
        })}
      </g>
    </Canvas>
  );
}
