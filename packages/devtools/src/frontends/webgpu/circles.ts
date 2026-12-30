import { type Entity, R, Self, system, type World } from '@koota/core';
import { measureLabel } from '../../graph/labels';
import type { LinkDraft, NodeDraft } from '../../graph/actions';
import {
  Graph,
  IsDragged,
  IsGone,
  IsHovered,
  IsPicked,
  IsPointed,
  Label,
  LeadsFrom,
  LeadsTo,
  Link,
  Node,
  View,
} from '../../graph/traits';
import { readRows } from './rows';
import { Circle, Renderer } from './traits';

/** Sets words on up to two lines of 17 letters, with dots in place of what does not fit. */
export function wrapWords(words: string[]): string[] {
  const cut = (text: string) => `${text.slice(0, 16).replace(/…$/, '')}…`;
  const lines = [''];
  for (const word of words.map((word) => (word.length > 17 ? cut(word) : word))) {
    const line = lines.at(-1)!;
    const longer = line ? `${line} ${word}` : word;
    if (longer.length <= 17) lines[lines.length - 1] = longer;
    else if (lines.length === 1) lines.push(word);
    else return [lines[0], cut(line)];
  }
  return lines;
}

const measureLines = (lines: string[]) => Math.max(...lines.map((line) => line.length)) * 5.45;

/** The room of a circle that stands for so many entities, which grows as they double. */
export function measureCircle(count: number, lines: string[]) {
  const size = 24 + Math.min(5, Math.round(Math.log2(count))) * 6;
  const foot = 5 + 11 * lines.length;
  return { width: Math.max(size, measureLines(lines)), height: size + foot, foot };
}

/** Where a circle is on its node, and how far the text below reaches while it is large enough to read. */
export function readCircle(world: World, node: Entity) {
  const { height, foot } = world.get(node, Node)!;
  const { scale } = world.get(world.queryFirst(Graph)!, View)!;
  return { middle: -foot / 2, radius: (height - foot) / 2, foot: scale < 0.4 ? 0 : foot };
}

/** Whether a place is on a circle or what is written below, as seen from the middle of its node. */
export function isOnCircle(world: World, node: Entity, x: number, y: number): boolean {
  const { middle, radius, foot } = readCircle(world, node);
  const below = y - middle - radius;
  if (Math.hypot(x, y - middle) <= radius) return true;
  return below > 0 && below < foot && Math.abs(x) < measureLines(world.get(node, Circle)!.lines) / 2;
}

/** Gives each circle the room of its widest label, so that those of its neighbors stay apart. */
export function makeRoomForLabels(nodes: NodeDraft[], links: LinkDraft[]) {
  const widths = new Map<string, number>();
  for (const { from, to, label: text = '', count = 0 } of links) {
    const width = measureLabel({ text, count });
    for (const id of [from, to]) widths.set(id, Math.max(widths.get(id) ?? 0, width));
  }
  for (const node of nodes) node.width = Math.max(node.width, widths.get(node.id) ?? 0);
}

const mix = (color: string, part: number, base = 'transparent') =>
  `color-mix(in srgb, var(${color}) ${part}%, ${base})`;

/** Draws the links between circles with what they say, then what is below the circles, and then those. */
export const drawCircles = system((world) => {
  if (world.queryFirst(Circle) === undefined) return;
  const renderer = world.get(world.queryFirst(Renderer)!, Renderer)!;
  const nodeRows = readRows(world, Circle);
  const linkRows = readRows(world, Link);

  const links = world.query(Self, R(Link, Label), LeadsFrom('*'), LeadsTo('*'));
  links.each((link, { bend }, { text, count, along }, from, to) => {
    const isGone = world.has(link, IsGone);
    const [start, end] = [readCircle(world, from), readCircle(world, to)];
    renderer.addLink({
      ends: [nodeRows.get(from)!, nodeRows.get(to)!],
      start: [0, start.middle],
      end: [0, end.middle],
      radii: [start.radius, end.radius],
      feet: [start.foot, end.foot],
      bend,
      color: mix('--text', 38),
      width: 1.2,
      isDashed: isGone,
    });

    const anchor = { row: linkRows.get(link)!, along };
    const shown = { text, count: isGone ? 0 : count };
    const width = measureLabel(shown);
    renderer.addBox(anchor, [-width / 2 - 2, -5.5, width + 4, 11], { fill: 'var(--bg-panel)' });
    const font = { size: 8, weight: 500 };
    const left = renderer.addText(anchor, [-width / 2, 0], text, {
      ...font,
      color: 'var(--text-secondary)',
    });
    if (shown.count > 1) {
      renderer.addText(anchor, [left, 0], ` ×${count}`, { ...font, color: 'var(--text)' });
    }
  });

  const circles = world.query(Self, R(Circle));
  circles.each((node, { lines, entity }) => {
    const { middle, radius, foot } = readCircle(world, node);
    if (foot === 0) return;
    const anchor = { row: nodeRows.get(node)! };
    const top = middle + radius + 4;
    const width = measureLines(lines) + 4;
    renderer.addBox(anchor, [-width / 2, top, width, 11 * lines.length], { fill: 'var(--bg-panel)' });
    lines.forEach((line, i) =>
      renderer.addText(anchor, [0, top + 5.5 + 11 * i], line, {
        size: 9,
        weight: 500,
        color: entity === undefined ? 'var(--text-soft)' : 'var(--text)',
        isCentered: true,
      })
    );
  });

  circles.each((node, { label, entity, isPinned }) => {
    const { middle, radius } = readCircle(world, node);
    const anchor = { row: nodeRows.get(node)! };
    const isGone = world.has(node, IsGone);
    const isLit = [IsDragged, IsHovered, IsPointed, IsPicked].some((tag) => world.has(node, tag));
    const isGroup = entity === undefined;
    const color = isGroup ? '--text-secondary' : '--accent';
    const around = (radius: number) => [-radius, middle - radius, 2 * radius, 2 * radius] as const;

    if (isPinned) {
      renderer.addBox(anchor, around(radius + 3), {
        stroke: mix('--accent', 50),
        radius: radius + 3,
      });
    }
    renderer.addBox(anchor, around(radius), {
      fill: mix(color, isLit ? 35 : 20, 'var(--bg-panel)'),
      stroke: isLit ? 'var(--text)' : mix(color, isGroup ? 70 : 100),
      strokeWidth: 1.4,
      isDashed: isGone,
      radius,
    });
    renderer.addText(anchor, [0, middle], isGone && isGroup ? '0' : label, {
      size: 10,
      weight: 600,
      color: 'var(--text)',
      isCentered: true,
    });
  });
});
