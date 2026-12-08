import type { World } from 'koota';
import { inputActions } from '../../input/actions';
import { runSchedule as advanceSimulation } from '../headless/schedule';

export function attachKeyboard(world: World, target: Window) {
  const keys = new Set<string>();
  const controls = inputActions(world);

  function publish(now: number) {
    // Finish ticks under the old controls so a short tap between frames still moves the ship.
    if (!target.document.hidden) advanceSimulation(world, now);
    controls.set({
      x:
        Number(keys.has('arrowright') || keys.has('d')) -
        Number(keys.has('arrowleft') || keys.has('a')),
      y:
        Number(keys.has('arrowup') || keys.has('w')) - Number(keys.has('arrowdown') || keys.has('s')),
      firing: keys.has(' '),
    });
  }
  function change(event: KeyboardEvent) {
    const key = event.code === 'Space' ? ' ' : event.key.toLowerCase();
    if (event.type === 'keydown') {
      if (keys.has(key)) return;
      keys.add(key);
    } else if (!keys.delete(key)) return;
    publish(event.timeStamp);
  }
  function clear() {
    keys.clear();
    publish(performance.now());
  }

  const controller = new AbortController();
  const options = { signal: controller.signal };
  target.addEventListener('keydown', change, options);
  target.addEventListener('keyup', change, options);
  target.addEventListener('blur', clear, options);
  return () => {
    controller.abort();
    clear();
  };
}
