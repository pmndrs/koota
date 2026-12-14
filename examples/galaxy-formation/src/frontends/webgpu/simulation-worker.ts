import { cosmosActions } from '../../cosmos/actions';
import { DARK_MATTER_COUNT, GAS_COUNT } from '../../cosmos/config';
import { runSteps } from '../../schedule';
import { timeActions } from '../../time/actions';
import { updateTime } from '../../time/systems';
import { Pace } from '../../time/traits';
import { createPool } from '../../workers/pool';
import { Workers } from '../../workers/traits';
import { createWorld } from '../../world';
import { spriteActions } from './actions';
import { simulationSchedule } from './schedule';
import { snapshot, type Snapshot } from './snapshot';

export type FrameRequest = {
  now: number;
  speed: number;
  visible: boolean;
  data: Float32Array<ArrayBuffer>;
};
export type FrameResponse = {
  rate: number;
  frame?: Snapshot;
  data: Float32Array<ArrayBuffer>;
};

const world = createWorld();
if (typeof SharedArrayBuffer !== 'undefined' && typeof Worker !== 'undefined') {
  const count = Math.min(7, Math.max(0, navigator.hardwareConcurrency - 2));
  // Loading a nested worker can need the coordinator's event loop. Only wait on
  // helpers that have already started listening for work.
  const helpers: Worker[] = [];
  world.add(Workers(createPool(helpers)));
  for (let i = 0; i < count; i++) {
    const helper = new Worker(new URL('../../workers/worker.ts', import.meta.url), {
      type: 'module',
    });
    helper.addEventListener('message', () => helpers.push(helper), { once: true });
  }
}
cosmosActions(world).initialize();
spriteActions(world).attach();
let darkMatter = false;

self.onmessage = ({ data: request }: MessageEvent<FrameRequest>) => {
  const { now, speed, visible, data } = request;
  timeActions(world).setSpeed(speed);
  updateTime(world, now, 0.1);
  const start = performance.now();
  const stepped = runSteps(world, simulationSchedule, () => performance.now() - start < 12);
  const reply: FrameResponse = { rate: world.get(Pace)!.rate, data };
  if (stepped || visible !== darkMatter || !data.length) {
    // At most 14 floats per star (8 while still gas) and 8 per dark matter particle.
    if (!data.length) reply.data = new Float32Array(14 * GAS_COUNT + 8 * DARK_MATTER_COUNT);
    reply.frame = snapshot(world, visible, reply.data);
    darkMatter = visible;
  }
  self.postMessage(reply, { transfer: [reply.data.buffer] });
};
