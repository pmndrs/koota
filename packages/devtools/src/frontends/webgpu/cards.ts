import { type Entity, R, system, type World } from '@koota/core';
import {
  Graph,
  HasHoveredButton,
  IsDragged,
  IsHovered,
  IsPicked,
  IsPreviewed,
  LeadsFrom,
  LeadsTo,
  Link,
  Node,
  Place,
  Room,
  View,
} from '../../graph/traits';
import { readRows } from './rows';
import { Card, Renderer } from './traits';

/** Where the card is drawn and can be picked, relative to the middle of its node. */
export function cardBox(world: World, node: Entity) {
  const { width, height } = world.get(node, Node)!;
  const { rows, full } = world.get(node, Card)!;
  const box = { left: -width / 2, top: -height / 2, width, height, rows };
  if (!full || !world.has(node, IsPreviewed)) return box;

  // Grow from the button, shifting only as far as the edges of the canvas require.
  const graph = world.queryFirst(Graph)!;
  const view = world.get(graph, View)!;
  const room = world.get(graph, Room)!;
  const place = world.get(node, Place)!;
  const fit = (start: number, size: number, origin: number, room: number) => {
    const limit = room / view.scale - size;
    // A card larger than the canvas still has to pan with the graph.
    if (limit < 0) return start;
    const pad = Math.min(6 / view.scale, limit / 2);
    return Math.max(origin + pad, Math.min(start, origin + limit - pad));
  };
  box.width = Math.max(width, full.width);
  box.height = full.height;
  box.left = fit(width / 2 - box.width, box.width, -view.x / view.scale - place.x, room.width);
  box.top = fit(box.top, box.height, -view.y / view.scale - place.y, room.height);
  box.rows = full.rows;
  return box;
}

type Corner = readonly [x: number, y: number];

const tint = (color: string, part: number, base = 'transparent') =>
  `color-mix(in srgb, var(${color}) ${part}%, ${base})`;

/**
 * Which sides of two cards face each other, the left one as 0 and the right one as 1. A link between
 * cards that are above each other runs around the right of both.
 */
function findSides(world: World, from: Entity, to: Entity): [from: number, to: number] {
  const distance = world.get(to, Place)!.x - world.get(from, Place)!.x;
  const apart = (world.get(from, Node)!.width + world.get(to, Node)!.width) / 2;
  return distance >= apart ? [1, 0] : distance <= -apart ? [0, 1] : [1, 1];
}

/** The card that is hovered or dragged lies over its neighbors without moving them. */
export const drawCards = system((world) => {
  const cards = world.query(R(Card));
  if (cards.length === 0) return;
  const renderer = world.get(world.queryFirst(Renderer)!, Renderer)!;
  const nodeRows = readRows(world, Card);
  const active = world.queryFirst(IsDragged, Card) ?? world.queryFirst(IsHovered, Card);

  world.query(R(Link), LeadsFrom('*'), LeadsTo('*')).each(({ end }, from, to) => {
    const start = cardBox(world, from);
    const into = cardBox(world, to);
    const isLit = from === active || to === active;
    const [startSide, endSide] = findSides(world, from, to);
    renderer.addLink({
      ends: [nodeRows.get(from)!, nodeRows.get(to)!],
      start: [start.left + startSide * start.width, start.top + 12.5],
      end: [into.left + endSide * into.width, into.top + Math.min(end, into.height - 11.5)],
      color: isLit ? 'var(--text)' : tint('--text', 32),
      width: 1.1,
      bend: startSide === endSide ? 20 : 0,
    });
  });

  const draw = (node: Entity) => {
    const { more, used, room, label, capacityLabel, emptyLabel } = world.get(node, Card)!;
    const { left, top, width, height, rows } = cardBox(world, node);
    const anchor = { row: nodeRows.get(node)! };
    const addBox = ([x, y]: Corner, [w, h]: Corner, style: Parameters<typeof renderer.addBox>[2]) =>
      renderer.addBox(anchor, [left + x, top + y, w, h], { radius: 3, ...style });
    const addText = (at: Corner, text: string, color: string, weight = 400) =>
      renderer.addText(anchor, [left + at[0], top + at[1]], text, {
        size: 9,
        weight,
        color,
      });

    addBox([0, 0], [width, height], {
      fill: tint('--text', node === active ? 9 : 4, 'var(--bg-panel)'),
    });
    addBox([0, 0], [width, 25], { fill: 'var(--surface-1)', round: 3 });
    const end = addText([8, 9], label, used > 0 ? 'var(--text)' : 'var(--text-soft)', 600);
    addText([end - left, 9], capacityLabel, 'var(--text-secondary)');
    if (room > 0)
      addBox([8, 18], [Math.max(1.5, room * 74), 3.5], { fill: 'var(--surface-2)', radius: 1 });
    if (used > 0)
      addBox([8, 18], [Math.max(1.5, used * 74), 3.5], { fill: 'var(--accent)', radius: 1 });

    if (!rows.length) addText([8, 35.5], emptyLabel, 'var(--text-soft)');
    rows.forEach(({ kind, lines, x, y }, i) => {
      if (kind === 'added' || kind === 'removed') {
        const color = kind === 'added' ? '--added' : '--removed';
        const top = i === 0 ? 25 : y - 6.5;
        const bottom = i === rows.length - 1 ? height : rows[i + 1].y - 6.5;
        addBox([0, top], [width, bottom - top], {
          fill: tint(color, 13),
          round: bottom === height ? 12 : 0,
        });
        addBox([8, y - 0.5], [5, 1], { fill: `var(${color})`, round: 0 });
        if (kind === 'added') addBox([10, y - 2.5], [1, 5], { fill: 'var(--added)', round: 0 });
      }
      const name =
        kind === 'shared' ? '--text-secondary' : kind === 'removed' ? '--removed' : '--text-soft';
      lines.forEach((line, j) => addText([x, y + 13 * j], line, `var(${name})`));
    });
    if (more) {
      const { size, inset, expanded } = more;
      const isLit = world.has(node, HasHoveredButton);
      const x = width - inset - size;
      if (isLit) addBox([x, inset], [size, size], { fill: 'var(--surface-2)', radius: 2 });
      renderer.addGlyph(
        anchor,
        [left + x, top + inset],
        renderer.atlas.getChevron(size, expanded),
        isLit ? 'var(--text)' : 'var(--text-secondary)'
      );
    }
    if (world.has(node, IsPicked)) addBox([0, 0], [width, height], { stroke: 'var(--text)' });
  };
  for (const node of cards) if (node !== active) draw(node);
  if (active !== undefined) draw(active);
});
