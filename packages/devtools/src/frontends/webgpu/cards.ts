import { type Entity, R, Self, system, type Trait } from '@koota/core';
import type { LinkedArchetype } from '../../archetypes/archetype-links';
import {
  Extent,
  IsHovered,
  IsPicked,
  LeadsFrom,
  LeadsTo,
  Link,
  Node,
  Place,
} from '../../graph/traits';
import { getTraitName } from '../../traits/trait-info';
import { readRows } from './rows';
import { Card, Renderer } from './traits';

/** A trait on a card, and whether the table has it unlike those that lead to it. */
export interface CardRow {
  trait: Trait;
  kind: 'own' | 'added' | 'removed' | 'shared';
}

/** All traits of a table that no other leads to, and of the next ones only what differs. */
export function listRows({ traits, links }: LinkedArchetype): CardRow[] {
  if (links.length === 0) return traits.map((trait) => ({ trait, kind: 'own' }));
  const added = new Set(links.flatMap((link) => link.added));
  const removed = new Set(links.flatMap((link) => link.removed));
  return [
    ...[...removed].map((trait): CardRow => ({ trait, kind: 'removed' })),
    ...[...added].map((trait): CardRow => ({ trait, kind: 'added' })),
  ];
}

/** The rows with those that were left out after them. */
export function listAllRows({ traits }: LinkedArchetype, rows: CardRow[]): CardRow[] {
  const others = traits.filter((trait) => !rows.some((row) => row.trait === trait));
  return [...rows, ...others.map((trait): CardRow => ({ trait, kind: 'shared' }))];
}

/** The middle of a row, from the top of its card. */
export const getRowY = (index: number) => 22 + index * 12;

const hasSign = ({ kind }: CardRow) => kind !== 'own';

/** The size of a card, by the width of a letter in the font of the devtools. */
export function measureCard(rows: CardRow[]) {
  const widths = rows.map((row) => getTraitName(row.trait).length * 5.45 + (hasSign(row) ? 9 : 0));
  // No narrower than what a card without rows says.
  return {
    width: Math.max(rows.length === 0 ? 82 : 34, ...widths) + 12,
    height: getRowY(Math.max(1, rows.length)) - 4,
  };
}

type Corner = readonly [x: number, y: number];

const tint = (color: string, part: number, base = 'transparent') =>
  `color-mix(in srgb, var(${color}) ${part}%, ${base})`;

/**
 * Draws the links between tables and then their cards. The head of a card has the number of its
 * entities and is filled as far as its room is used. The one that is hovered has all of its traits,
 * lies over the others, and moves to where the graph has room for it.
 */
export const drawCards = system((world) => {
  const cards = world.query(R(Card));
  if (cards.length === 0) return;
  const renderer = world.get(world.queryFirst(Renderer)!, Renderer)!;
  const extent = world.get(world.queryFirst(Extent)!, Extent)!;
  const nodeRows = readRows(world, Card);

  /** Where a card is from the middle of its node, and how large. */
  const boxes = new Map<Entity, { x: number; y: number; width: number; height: number }>();
  world.query(Self, R(Card, Node, Place)).each((node, { allRows }, { width, height }, { x, y }) => {
    const box = { x: -width / 2, y: -height / 2, width, height };
    if (world.has(node, IsHovered)) {
      Object.assign(box, measureCard(allRows));
      box.x = Math.max(0, Math.min(x + box.x, extent.width - box.width)) - x;
      box.y = Math.max(0, Math.min(y + box.y, extent.height - box.height)) - y;
    }
    boxes.set(node, box);
  });

  world.query(R(Link), LeadsFrom('*'), LeadsTo('*')).each(({ end }, from, to) => {
    const [start, into] = [boxes.get(from)!, boxes.get(to)!];
    const isLit = world.has(from, IsHovered) || world.has(to, IsHovered);
    renderer.addLink({
      ends: [nodeRows.get(from)!, nodeRows.get(to)!],
      // From the middle of the head to the row that it is about.
      start: [start.x + start.width, start.y + 7],
      end: [into.x, into.y + end],
      color: isLit ? 'var(--text)' : tint('--text', 32),
      width: 1.1,
    });
  });

  const drawCard = (node: Entity) => {
    const isOpen = world.has(node, IsHovered);
    const { rows, allRows, used, label } = world.get(node, Card)!;
    const { x, y, width, height } = boxes.get(node)!;
    const anchor = { row: nodeRows.get(node)! };
    const addBox = (
      [left, top]: Corner,
      [width, height]: Corner,
      style: Parameters<typeof renderer.addBox>[2]
    ) => renderer.addBox(anchor, [x + left, y + top, width, height], { radius: 3, ...style });
    const addText = (at: Corner, text: string, color: string, weight = 400) =>
      renderer.addText(anchor, [x + at[0], y + at[1]], text, { size: 9, weight, color });

    addBox([0, 0], [width, height], { fill: tint('--text', isOpen ? 9 : 4, 'var(--bg-panel)') });
    addBox([0, 0], [width, 14], { fill: 'var(--surface-2)', round: 3 });
    if (used > 0) {
      const fill = tint('--accent', 55);
      addBox([0, 0], [Math.max(1.5, width * used), 14], { fill, round: used < 1 ? 1 : 3 });
    }
    addText([6, 7], label, `var(${used > 0 ? '--text' : '--text-secondary'})`, 600);

    const shown = isOpen ? allRows : rows;
    if (shown.length === 0) addText([6, getRowY(0)], 'No table traits', 'var(--text-soft)');
    shown.forEach((row, i) => {
      const middle = getRowY(i);
      const isLast = i === shown.length - 1;
      const color = { added: '--added', removed: '--removed', shared: '', own: '' }[row.kind];
      if (color) {
        // The first and the last row reach to the edges of the card.
        const [top, bottom] = [i === 0 ? 14 : middle - 6, isLast ? height : middle + 6];
        addBox([0, top], [width, bottom - top], { fill: tint(color, 13), round: isLast ? 12 : 0 });
        addBox([6, middle - 0.5], [5, 1], { fill: `var(${color})`, round: 0 });
      }
      if (row.kind === 'added')
        addBox([8, middle - 2.5], [1, 5], { fill: `var(${color})`, round: 0 });
      const names = { added: '--text-soft', own: '--text-soft', shared: '--text-secondary' };
      const name = row.kind === 'removed' ? '--removed' : names[row.kind];
      addText([hasSign(row) ? 15 : 6, middle], getTraitName(row.trait), `var(${name})`);
    });
    if (world.has(node, IsPicked)) addBox([0, 0], [width, height], { stroke: 'var(--text)' });
  };
  for (const node of cards) if (!world.has(node, IsHovered)) drawCard(node);
  const hovered = world.queryFirst(IsHovered);
  if (hovered) drawCard(hovered);
});
