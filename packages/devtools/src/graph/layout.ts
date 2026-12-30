import { type Entity, R, Self, system, type World } from '@koota/core';
import {
  Graph,
  LeadsFrom,
  LeadsTo,
  Link,
  NeedsLayout,
  NeedsPlaces,
  Node,
  Part,
  Rank,
  Slot,
} from './traits';

/**
 * The layout puts the nodes in ranks along the way that the links lead. Each step is a system that
 * leaves what it found in a trait for the next one. A graph that leads to the right is laid out as
 * if it led down, and is turned at the end.
 */

const queryLinks = (world: World) => world.query(LeadsFrom('*'), LeadsTo('*'));

function sortNodes(world: World): Entity[] {
  const nodes = world.query(R(Node));
  const orders = new Map<Entity, number>();
  nodes.select(Self, R(Node)).each((node, { order }) => orders.set(node, order));
  return [...orders.keys()].sort((a, b) => orders.get(a)! - orders.get(b)!);
}

/** Gives the nodes that links join the same part, by the order of its first node. */
export const findParts = system((world) => {
  const parts = world.query(Part);
  world.query(Part, R(Node)).each((part, { order }) => {
    part.value = order;
  });

  const links = queryLinks(world);
  for (let isDone = false; !isDone;) {
    isDone = true;
    links.each((from, to) => {
      const [a, b] = [parts.get(from).value, parts.get(to).value];
      if (a === b) return;
      parts.get(a < b ? to : from).value = Math.min(a, b);
      isDone = false;
    });
  }
});

/** Puts each node a rank after the last one that leads to it. */
export const rankNodes = system((world) => {
  const ranks = world.query(Rank);
  const links = queryLinks(world);

  const left = new Set(sortNodes(world));
  while (left.size > 0) {
    const next = new Set(left);
    links.each((from, to) => {
      if (from !== to && left.has(from)) next.delete(to);
    });
    // All that are left are in a circle or come after one, which then starts at its first node.
    if (next.size === 0) next.add(left.values().next().value!);

    for (const node of next) {
      ranks.get(node).value = 0;
      left.delete(node);
    }
    links.each((from, to) => {
      if (!next.has(to) || next.has(from) || left.has(from)) return;
      const rank = ranks.get(from).value + 1;
      if (rank > ranks.get(to).value) ranks.get(to).value = rank;
    });
  }

  // One that nothing leads to goes right before the first that it leads to.
  const starts = new Map<Entity, number>();
  links.each((from, to) => {
    if (from !== to)
      starts.set(from, Math.min(starts.get(from) ?? Infinity, ranks.get(to).value - 1));
  });
  links.each((from, to) => {
    if (from !== to) starts.delete(to);
  });
  for (const [node, rank] of starts) ranks.get(node).value = rank;
});

/**
 * Works out how close to its goal each box of a row gets when none of them touch. Those that would
 * overlap form a block, which goes to the middle of what its boxes want.
 */
function separate(goals: number[], sizes: number[], gap: number): number[] {
  const offsets: number[] = [];
  const blocks: { sum: number; count: number }[] = [];
  goals.forEach((goal, i) => {
    offsets.push(i === 0 ? 0 : offsets[i - 1] + (sizes[i - 1] + sizes[i]) / 2 + gap);
    let block = { sum: goal - offsets[i], count: 1 };
    while (blocks.length > 0) {
      const { sum, count } = blocks.at(-1)!;
      if (sum / count < block.sum / block.count) break;
      block = { sum: sum + block.sum, count: count + block.count };
      blocks.pop();
    }
    blocks.push(block);
  });
  const starts = blocks.flatMap(({ sum, count }) => Array<number>(count).fill(sum / count));
  return starts.map((start, i) => start + offsets[i]);
}

/**
 * Pulls the nodes to the middle of those they are linked to, from the first rank to the last and
 * back. Each row is sorted by where its nodes are pulled, which also keeps links from crossing.
 */
export const placeNodes = system((world) => {
  const { leads, gap, rankGap } = world.get(world.queryFirst(Graph)!, Graph)!;
  const [width, height] =
    leads === 'down' ? (['width', 'height'] as const) : (['height', 'width'] as const);
  const parts = world.query(R(Part));
  const ranks = world.query(R(Rank));
  const slots = world.query(Slot);

  /** The rows of each rank, one for each part, so that a part comes out as if it were alone. */
  const rows: Map<number, Entity[]>[] = [];
  for (const node of sortNodes(world)) {
    const rank = (rows[ranks.get(node).value] ??= new Map());
    const part = parts.get(node).value;
    if (!rank.has(part)) rank.set(part, []);
    rank.get(part)!.push(node);
  }

  const setRow = (row: Entity[], goals: number[]) => {
    const sizes = row.map((node) => slots.get(node)[width]);
    separate(goals, sizes, gap).forEach((x, i) => (slots.get(row[i]).x = x));
  };
  for (const rank of rows) for (const row of rank.values()) setRow(row, Array(row.length).fill(0));

  const links = queryLinks(world);
  const pull = (rank: number, by: 'before' | 'after' | 'both') => {
    const goals = new Map<Entity, { sum: number; count: number }>();
    const add = (node: Entity, other: Entity) => {
      if (ranks.get(node).value !== rank) return;
      const { sum, count } = goals.get(node) ?? { sum: 0, count: 0 };
      goals.set(node, { sum: sum + slots.get(other).x, count: count + 1 });
    };
    links.each((from, to) => {
      if (by !== 'after') add(to, from);
      if (by !== 'before') add(from, to);
    });
    for (const row of rows[rank].values()) {
      const pulled = row.map((node) => {
        const goal = goals.get(node);
        return { node, x: goal ? goal.sum / goal.count : slots.get(node).x };
      });
      if (by !== 'both') pulled.sort((a, b) => a.x - b.x);
      pulled.forEach(({ node }, i) => (row[i] = node));
      setRow(
        row,
        pulled.map(({ x }) => x)
      );
    }
  };
  const down = [...rows.keys()];
  const up = down.toReversed();
  for (let round = 0; round < 4; round++) {
    for (const rank of down) pull(rank, 'before');
    for (const rank of up) pull(rank, 'after');
  }
  for (const rank of [...down, ...up]) pull(rank, 'both');

  // The nodes of a rank are in line, whatever is written below them. It is as high as they need.
  const nodes = world.query(R(Node));
  const depths = new Map<number, number>();
  for (const rank of rows) {
    for (const [part, row] of rank) {
      const start = depths.get(part) ?? 0;
      const feet = row.map((node) => nodes.get(node).foot);
      const halves = row.map((node, i) => (slots.get(node)[height] - feet[i]) / 2);
      const middle = start + Math.max(...halves);
      row.forEach((node, i) => (slots.get(node).y = middle + feet[i] / 2));
      depths.set(part, middle + Math.max(...halves.map((half, i) => half + feet[i])) + rankGap);
    }
  }
  if (leads === 'down') return;
  slots.each((slot) => {
    [slot.x, slot.y] = [slot.y, slot.x];
  });
});

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Sets boxes in rows, each of them no wider than the limit unless one box is. */
function setInRows(boxes: Box[], limit: number, gap: number) {
  const corners: { x: number; y: number }[] = [];
  let [x, y, rowHeight, width] = [0, 0, 0, 0];
  for (const { left, top, right, bottom } of boxes) {
    if (x > 0 && x + right - left > limit) {
      y += rowHeight + gap;
      x = rowHeight = 0;
    }
    corners.push({ x, y });
    x += right - left + gap;
    rowHeight = Math.max(rowHeight, bottom - top);
    width = Math.max(width, x - gap);
  }
  return { corners, width, height: y + rowHeight, side: Math.max(width, y + rowHeight) };
}

/**
 * Sets the parts in rows that together come closest to a square. Many small parts then fill the
 * panel instead of one long line.
 */
export const packParts = system((world) => {
  const { gap } = world.get(world.queryFirst(Graph)!, Graph)!;
  const boxes = new Map<number, Box>();
  world.query(R(Part, Slot)).each(({ value: part }, { x, y, width, height }) => {
    const box = boxes.get(part) ?? {
      left: Infinity,
      top: Infinity,
      right: -Infinity,
      bottom: -Infinity,
    };
    boxes.set(part, {
      left: Math.min(box.left, x - width / 2),
      top: Math.min(box.top, y - height / 2),
      right: Math.max(box.right, x + width / 2),
      bottom: Math.max(box.bottom, y + height / 2),
    });
  });
  const parts = [...boxes.keys()].sort((a, b) => a - b);
  const inOrder = parts.map((part) => boxes.get(part)!);

  // Wider rows only help while the graph is taller than wide. Of two that are as large, the one
  // that leaves fewer rows short is better.
  let best = setInRows(inOrder, 0, gap);
  for (let limit = best.width; limit <= best.side; limit += gap) {
    const next = setInRows(inOrder, limit, gap);
    if ((best.side - next.side || best.height - next.height) > 0) best = next;
  }

  const corners = new Map(parts.map((part, i) => [part, best.corners[i]]));
  world.query(R(Part), Slot).each(({ value: part }, slot) => {
    slot.x += corners.get(part)!.x - boxes.get(part)!.left;
    slot.y += corners.get(part)!.y - boxes.get(part)!.top;
  });
});

/** Bends the links between the same two nodes away from each other. */
export const spreadLinks = system((world) => {
  const between = new Map<string, Entity[]>();
  world.query(Self, LeadsFrom('*'), LeadsTo('*')).each((link, from, to) => {
    const ends = `${Math.min(from, to)} ${Math.max(from, to)}`;
    between.set(ends, [...(between.get(ends) ?? []), link]);
  });
  for (const links of between.values()) {
    links.forEach((link, i) => world.set(link, Link, { bend: (i - (links.length - 1) / 2) * 12 }));
  }
});

const steps = [findParts, rankNodes, placeNodes, packParts, spreadLinks];

/** Lays the graph out if nodes or links came or went. The same ones always come out the same. */
export const layOut = system((world) => {
  if (!world.queryFirst(Graph, NeedsLayout)) return;
  world.query(NeedsLayout).remove(NeedsLayout);
  for (const step of steps) step(world);
  world.query(Graph).add(NeedsPlaces);
});
