import { createWorld as createKootaWorld } from 'koota';
import { DragSamples, Pointer, Viewport } from './input/traits';
import { Time } from './time/traits';

export function createWorld() {
  const world = createKootaWorld();
  world.add(Time, Pointer, Viewport, DragSamples);
  return world;
}
