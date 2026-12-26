import { Graph, type GraphLabel, layout } from '@dagrejs/dagre';
import { useMemo } from 'react';
import { useTween } from './use-tween';

export interface LayoutNodeInput {
  id: string;
  width: number;
  height: number;
}

export interface LayoutEdgeInput {
  id: string;
  source: string;
  target: string;
  labelWidth?: number;
  labelHeight?: number;
}

export interface NodeBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutResult {
  positions: Map<string, NodeBox>;
  width: number;
  height: number;
}

const EMPTY_LAYOUT: LayoutResult = { positions: new Map(), width: 0, height: 0 };

/**
 * Structural fingerprint of a graph. Two graphs with the same signature lay out identically,
 * so callers can skip dagre (and keep every node where it is) when only counts changed.
 */
function layoutSignature(nodes: LayoutNodeInput[], edges: LayoutEdgeInput[]): string {
  const n = nodes.map((node) => `${node.id}:${Math.round(node.width)}x${Math.round(node.height)}`);
  const e = edges.map((edge) => `${edge.source}>${edge.target}`);
  return `${n.join(';')}#${e.join(';')}`;
}

/**
 * Layered layout from top to bottom, unless the options say otherwise. Inputs are sorted before
 * insertion so the result depends only on graph structure, never on the order the world happened
 * to yield entities.
 */
export function layoutGraph(
  nodes: LayoutNodeInput[],
  edges: LayoutEdgeInput[],
  options?: GraphLabel
): LayoutResult {
  if (nodes.length === 0) return EMPTY_LAYOUT;

  const g = new Graph({ multigraph: true });
  g.setGraph({
    rankdir: 'TB',
    nodesep: 12,
    ranksep: 40,
    edgesep: 10,
    marginx: 14,
    marginy: 14,
    ...options,
  });
  g.setDefaultEdgeLabel(() => ({}));

  const sortedNodes = [...nodes].sort((a, b) => a.id.localeCompare(b.id));
  for (const node of sortedNodes) g.setNode(node.id, { width: node.width, height: node.height });

  const sortedEdges = [...edges].sort((a, b) => a.id.localeCompare(b.id));
  for (const edge of sortedEdges) {
    if (!g.hasNode(edge.source) || !g.hasNode(edge.target)) continue;
    g.setEdge(
      edge.source,
      edge.target,
      { width: edge.labelWidth ?? 0, height: edge.labelHeight ?? 0, labelpos: 'c' },
      edge.id
    );
  }

  layout(g);

  const positions = new Map<string, NodeBox>();
  for (const node of sortedNodes) {
    const laid = g.node(node.id);
    positions.set(node.id, { x: laid.x, y: laid.y, width: node.width, height: node.height });
  }

  const info = g.graph();
  return { positions, width: info.width ?? 0, height: info.height ?? 0 };
}

/** The nodes that edges join, each part in the order of its first node. */
function splitParts(nodes: LayoutNodeInput[], edges: LayoutEdgeInput[]): LayoutNodeInput[][] {
  const partOf = new Map(nodes.map((node) => [node.id, [node]]));
  for (const { source, target } of edges) {
    const [a, b] = [partOf.get(source)!, partOf.get(target)!];
    if (a === b) continue;
    a.push(...b);
    for (const { id } of b) partOf.set(id, a);
  }
  return [...new Set(nodes.map(({ id }) => partOf.get(id)!))];
}

/**
 * Lays each part of a graph out from left to right, and sets the parts in rows that together come
 * closest to a square. A graph of many small parts then fills the panel instead of one long line.
 */
export function layoutParts(nodes: LayoutNodeInput[], edges: LayoutEdgeInput[]): LayoutResult {
  const gap = 10;
  const parts = splitParts(nodes, edges).map((part) => {
    const ids = new Set(part.map(({ id }) => id));
    const own = edges.filter(({ source }) => ids.has(source));
    return layoutGraph(part, own, {
      rankdir: 'LR',
      nodesep: 7,
      ranksep: 20,
      marginx: 0,
      marginy: 0,
    });
  });

  const setInRows = (limit: number): LayoutResult => {
    const positions = new Map<string, NodeBox>();
    let [x, y, rowHeight, width] = [0, 0, 0, 0];
    for (const part of parts) {
      if (x > 0 && x + part.width > limit) {
        y += rowHeight + gap;
        x = rowHeight = 0;
      }
      for (const [id, box] of part.positions) {
        positions.set(id, { ...box, x: box.x + x, y: box.y + y });
      }
      x += part.width + gap;
      rowHeight = Math.max(rowHeight, part.height);
      width = Math.max(width, x - gap);
    }
    return { positions, width, height: y + rowHeight };
  };

  // Wider rows only help while the drawing is taller than wide. Of two that are as large, the one
  // that leaves fewer rows short is better.
  const sideOf = ({ width, height }: LayoutResult) => Math.max(width, height);
  let best = setInRows(0);
  for (let limit = best.width; limit <= sideOf(best); limit += gap) {
    const next = setInRows(limit);
    const gain = sideOf(best) - sideOf(next) || best.height - next.height;
    if (gain > 0) best = next;
  }
  return best;
}

function lerpLayout(from: LayoutResult, to: LayoutResult, t: number): LayoutResult {
  const positions = new Map<string, NodeBox>();
  for (const [id, box] of to.positions) {
    const { x, y } = from.positions.get(id) ?? box;
    positions.set(id, { ...box, x: x + (box.x - x) * t, y: y + (box.y - y) * t });
  }
  return { ...to, positions };
}

/**
 * The layout of a graph, and the one to draw while its nodes slide to their places. It is the same
 * object until the structure changes, so a count that changes moves nothing.
 */
export function useGraphLayout(
  nodes: LayoutNodeInput[],
  edges: LayoutEdgeInput[],
  lay: (nodes: LayoutNodeInput[], edges: LayoutEdgeInput[]) => LayoutResult
): [settled: LayoutResult, shown: LayoutResult] {
  const signature = layoutSignature(nodes, edges);
  // The signature stands for the nodes and edges.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const settled = useMemo(() => lay(nodes, edges), [lay, signature]);
  return [settled, useTween(settled, lerpLayout)];
}
