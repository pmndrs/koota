import { R, Self, system } from '@koota/core';
import { measureLabel } from '../../graph/labels';
import type { LinkDraft, NodeDraft } from '../../graph/actions';
import {
  IsDragged,
  IsGone,
  IsHovered,
  IsPicked,
  IsPointed,
  Label,
  LeadsFrom,
  LeadsTo,
  Link,
} from '../../graph/traits';
import { readRows } from './rows';
import { Circle, Renderer } from './traits';

/** The radius of a circle that stands for so many entities. A group grows as it doubles. */
export function getRadius(count: number): number {
  return 12 + Math.min(5, Math.round(Math.log2(count))) * 3;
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

/** Draws the links between circles with what they say, and then the circles. */
export const drawCircles = system((world) => {
  const circles = world.query(R(Circle));
  if (circles.length === 0) return;
  const renderer = world.get(world.queryFirst(Renderer)!, Renderer)!;
  const nodeRows = readRows(world, Circle);
  const linkRows = readRows(world, Link);

  const links = world.query(Self, R(Link, Label), LeadsFrom('*'), LeadsTo('*'));
  links.each((link, { bend }, { text, count, along }, from, to) => {
    const isGone = world.has(link, IsGone);
    const [start, end] = [circles.get(from).radius, circles.get(to).radius];
    renderer.addLink({
      ends: [nodeRows.get(from)!, nodeRows.get(to)!],
      radii: [start, end],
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

  world.query(Self, R(Circle)).each((node, { radius, label, entity, isPinned }) => {
    const anchor = { row: nodeRows.get(node)! };
    const isGone = world.has(node, IsGone);
    const isLit = [IsDragged, IsHovered, IsPointed, IsPicked].some((tag) => world.has(node, tag));
    const isGroup = entity === undefined;
    const color = isGroup ? '--text-secondary' : '--accent';
    const around = (radius: number) => [-radius, -radius, 2 * radius, 2 * radius] as const;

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
    renderer.addText(anchor, [0, 0], isGone && isGroup ? '0' : label, {
      size: 10,
      weight: 600,
      color: 'var(--text)',
      isCentered: true,
    });
  });
});
