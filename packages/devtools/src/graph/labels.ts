import { type Entity, R, Self, system } from '@koota/core';
import { Graph, Label, LeadsFrom, LeadsTo, Link, Node, Part, Place } from './traits';

/** How many pixels a label takes, by the width of a letter in the font of the devtools. */
export function measureLabel({ text, count }: { text: string; count: number }): number {
  return (count > 1 ? `${text} ×${count}` : text).length * 4.8;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const meets = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

interface Circle {
  x: number;
  y: number;
  radius: number;
  /** How far what is written below it reaches under it. */
  foot: number;
}

/**
 * The way of a link from the rim of one node to that of another, as a frontend draws it. Below a node
 * it keeps clear of what is written there.
 */
function traceLink(from: Circle, to: Circle, bend: number) {
  if (from === to) {
    const [x, y] = [from.x + from.radius, from.y];
    const reach = 22 + Math.abs(bend) * 2;
    const half = from.radius / 2;
    return { x: [x, x + reach, x + reach, x], y: [y - half, y - half - 8, y + half + 8, y + half] };
  }
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const length = Math.hypot(dx, dy) || 1;
  let [x0, x3] = [from.x + (dx / length) * from.radius, to.x - (dx / length) * to.radius];
  let [y0, y3] = [from.y + (dy / length) * from.radius, to.y - (dy / length) * to.radius];
  const [fromEnd, toEnd] = [from, to].map(({ y, radius, foot }) => y + radius + foot);
  if (y3 > fromEnd) [x0, y0] = [from.x, fromEnd];
  else if (y0 > toEnd) [x3, y3] = [to.x, toEnd];
  const reach = Math.max(Math.abs(y3 - y0) / 2, 16) * (y3 < y0 ? -1 : 1);
  const [a, d] = [x0 + bend * 0.4, x3 + bend * 0.4];
  return { x: [a, a + bend, d + bend, d], y: [y0, y0 + reach, y3 - reach, y3] };
}

function pointAt({ x, y }: Way, t: number) {
  const u = 1 - t;
  const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return {
    x: a * x[0] + b * x[1] + c * x[2] + d * x[3],
    y: a * y[0] + b * y[1] + c * y[2] + d * y[3],
  };
}

type Way = ReturnType<typeof traceLink>;

/**
 * Points along the links, kept by the cell of the graph that they are in. Those in a box are found
 * without going over all of them.
 */
function createPoints() {
  const cells = new Map<number, { x: number; y: number; way: Way }[]>();
  const toCell = (value: number) => Math.floor(value / 24);
  const toKey = (column: number, row: number) => row * 65536 + column;

  return {
    add(way: Way) {
      for (let i = 0; i <= 12; i++) {
        const { x, y } = pointAt(way, i / 12);
        const key = toKey(toCell(x), toCell(y));
        const cell = cells.get(key);
        if (cell) cell.push({ x, y, way });
        else cells.set(key, [{ x, y, way }]);
      }
    },
    /** How many points of the other links are in a box, up to the most that matter. */
    count({ left, top, right, bottom }: Box, own: Way, most: number): number {
      let count = 0;
      for (let row = toCell(top); row <= toCell(bottom); row++) {
        for (let column = toCell(left); column <= toCell(right); column++) {
          for (const { x, y, way } of cells.get(toKey(column, row)) ?? []) {
            const isInside = left < x && x < right && top < y && y < bottom;
            if (isInside && way !== own && ++count >= most) return count;
          }
        }
      }
      return count;
    },
  };
}

/** What a label has to stay clear of: all that is in the same part of the graph. */
interface Surroundings {
  circles: Circle[];
  points: ReturnType<typeof createPoints>;
  /** Those of the nodes, and then those of the links that have a place. */
  labels: Box[];
}

/**
 * Picks how far along its link each label is. A label takes the first of a few spots that is free of
 * other labels, links and nodes, or else the one with the least in it. One that has a free spot
 * keeps it.
 */
export const placeLabels = system((world) => {
  if (world.get(world.queryFirst(Graph)!, Graph)!.leads !== 'down') return;
  const circles = new Map<Entity, Circle>();
  const parts = new Map<number, Surroundings>();
  world.query(Self, R(Node, Place, Part)).each((node, size, { x, y }, { value: part }) => {
    const { width, height, foot } = size;
    const circle = { x, y: y - foot / 2, radius: (height - foot) / 2, foot };
    circles.set(node, circle);
    if (!parts.has(part)) parts.set(part, { circles: [], points: createPoints(), labels: [] });
    const { circles: others, labels } = parts.get(part)!;
    others.push(circle);
    const bottom = y + height / 2;
    labels.push({ left: x - width / 2, top: bottom - foot, right: x + width / 2, bottom });
  });

  const links = world.query(Label, LeadsFrom('*'), LeadsTo('*')).map((link) => {
    const [from, to] = [world.targetFor(link, LeadsFrom)!, world.targetFor(link, LeadsTo)!];
    const way = traceLink(circles.get(from)!, circles.get(to)!, world.get(link, Link)!.bend);
    const others = parts.get(world.get(from, Part)!.value)!;
    others.points.add(way);
    return { link, way, others, isLoop: from === to };
  });

  for (const { link, way, others, isLoop } of links) {
    const label = world.get(link, Label)!;
    const width = measureLabel(label) + 6;
    const spots = isLoop ? [0.5] : [label.along, 0.2, 0.34, 0.48, 0.62, 0.76, 0.1];
    let best: { along: number; box?: Box; taken: number } = { along: 0, taken: Infinity };
    for (const along of spots) {
      const { x, y } = pointAt(way, along);
      const box = { left: x - width / 2, top: y - 6, right: x + width / 2, bottom: y + 6 };
      let taken = 10 * others.labels.filter((other) => meets(box, other)).length;
      for (const { x, y, radius } of others.circles) {
        const dx = x - Math.max(box.left, Math.min(x, box.right));
        const dy = y - Math.max(box.top, Math.min(y, box.bottom));
        if (dx * dx + dy * dy < radius * radius) taken += 5;
      }
      if (taken < best.taken) taken += others.points.count(box, way, best.taken - taken);
      if (taken < best.taken) best = { along, box, taken };
      if (taken === 0) break;
    }
    others.labels.push(best.box!);
    world.set(link, Label, { along: best.along });
  }
});
