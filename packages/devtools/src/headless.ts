import type { World } from '@koota/core';
import { runSchedule } from './schedule';
import { createWorld, type WorldOptions } from './world';
import { worldActions } from './worlds/actions';

/** The world to inspect, or a list to pick from. */
export type WorldInput = World | readonly World[];

function listApps(input: WorldInput): readonly World[] {
  return Array.isArray(input) ? [...input] : [input as World];
}

/** Starts the devtools with no frontend. Whoever starts them also runs their schedule. */
export function startDevtools(input: WorldInput, options?: WorldOptions) {
  let apps = listApps(input);
  const world = createWorld(apps, options);
  const { list, follow, unfollow } = worldActions(world);
  follow();

  return {
    world,
    /** Changes the worlds to inspect, and says whether they are others than before. */
    update: (input: WorldInput): boolean => {
      const next = listApps(input);
      if (next.length === apps.length && next.every((app, i) => app === apps[i])) return false;
      apps = next;
      list(apps);
      return true;
    },
    stop: unfollow,
  };
}

/** Runs the devtools with no frontend until they are unmounted. */
export function runHeadless(input: WorldInput, options?: WorldOptions) {
  const { world, update, stop } = startDevtools(input, options);
  const timer = setInterval(() => runSchedule(world), 100);
  // The devtools must not keep a process going when the app is done.
  (timer as unknown as { unref?(): void }).unref?.();

  return {
    update: (input: WorldInput) => void update(input),
    unmount: () => {
      clearInterval(timer);
      stop();
    },
  };
}
