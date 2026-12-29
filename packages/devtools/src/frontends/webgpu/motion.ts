import type { Entity, World } from '@koota/core';
import { Graph } from '../../graph/traits';
import { Slide, Timing, ViewSlide } from './traits';

/** How long a node takes to its new place. It is there at once for who wants less motion. */
export const slideTime = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.001 : 320);

/** How far something is on its way that started then, which slows down towards the end. */
function ease(start: number, now: number): number {
  const left = 1 - Math.min(1, Math.max(0, (now - start) / slideTime()));
  return 1 - left ** 3;
}

const mix = (from: number, to: number, t: number) => from + (to - from) * t;

/** Where a node shows now. */
export function getPlace(world: World, node: Entity, now: number) {
  const [fromX, fromY, toX, toY] = world.get(node, Slide)!.path;
  const t = ease(world.get(node, Timing)!.value[0], now);
  return { x: mix(fromX, toX, t), y: mix(fromY, toY, t) };
}

/** Where the graph shows now. */
export function getView(world: World, now: number) {
  const { from, to, start } = world.get(world.queryFirst(Graph)!, ViewSlide)!;
  const t = ease(start, now);
  const [x, y, scale] = to.map((value, i) => mix(from[i], value, t));
  return { x, y, scale };
}
