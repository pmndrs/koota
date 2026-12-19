import type { SpawnBlackHole } from '../../black-holes/actions';
import type { ParticleCounts } from '../../cosmos/actions';
import { timeActions } from '../../time/actions';
import { Pace } from '../../time/traits';
import { createWorld } from '../../world';
import { cameraActions, spriteActions } from './actions';
import { createCamera, placementOffset } from './camera';
import { formatReadout, type Readout } from './readout';
import { createRenderer } from './renderer';
import { schedule } from './schedule';
import type { FrameRequest, FrameResponse } from './simulation-worker';
import { present } from './snapshot';
import { OrbitCamera, Playback, WebGPURenderer } from './traits';

type Input =
  | { type: 'resize'; width: number; height: number; ratio: number }
  | { type: 'visibility'; hidden: boolean }
  | { type: 'turn'; theta: number; phi: number }
  | { type: 'zoomTo'; level: number }
  | { type: 'zoom'; amount: number }
  | { type: 'zoomDirection'; direction: number }
  | { type: 'speed'; speed: number }
  | { type: 'particles'; counts: ParticleCounts; edit: number }
  | { type: 'placing'; active: boolean }
  | { type: 'spawn'; x: number; y: number; mass: number; infall: boolean }
  | { type: 'focus'; id: number }
  | { type: 'cycleFocus'; direction: -1 | 1 }
  | { type: 'darkMatter' };

export type SendInput = (input: Input) => void;

/** The rendering world owns the GPU and exchanges a single upload buffer with the simulation. */
export async function startView(
  canvas: OffscreenCanvas | HTMLCanvasElement,
  report: (data: Readout) => void
): Promise<SendInput> {
  const renderer = await createRenderer(canvas);
  renderer.layers.darkMatter.visible = false;
  const world = createWorld();
  world.add(WebGPURenderer(renderer), OrbitCamera(createCamera()), Playback);
  const camera = cameraActions(world);
  const simulation = new Worker(new URL('./simulation-worker.ts', import.meta.url), {
    type: 'module',
  });
  let hidden = false;
  let spawns: SpawnBlackHole[] | undefined;
  let counts: ParticleCounts | undefined;
  // The single transfer buffer allows one request in flight while newer edits accumulate.
  let requestedEdit = 0;
  let sentEdit = 0;
  let appliedEdit = 0;
  let data: Float32Array<ArrayBuffer> | undefined = new Float32Array(0);
  let lastReadout: Readout | undefined;
  let height = canvas.height;
  let changed = false;

  function requestSnapshot() {
    if (!data || hidden) return;
    const request: FrameRequest = {
      now: performance.now(),
      data,
      speed: world.get(Pace)!.speed,
      visible: renderer.layers.darkMatter.visible,
      counts,
      spawns,
    };
    simulation.postMessage(request, [data.buffer]);
    sentEdit = requestedEdit;
    counts = undefined;
    spawns = undefined;
    data = undefined;
  }

  simulation.onmessage = ({ data: reply }: MessageEvent<FrameResponse>) => {
    if (reply.frame) present(world, reply.frame);
    world.set(Pace, { rate: reply.rate });
    data = reply.data;
    appliedEdit = sentEdit;
    // When physics is behind, return the buffer as soon as the upload finishes.
    if (reply.behind) requestSnapshot();
    changed = true;
  };

  function frame(now: number) {
    if (!hidden) {
      const orbit = world.get(OrbitCamera)!.orbit;
      const distance = orbit[0];
      for (const system of schedule) system(world, now);
      requestSnapshot();
      if (changed || distance !== orbit[0] || (lastReadout?.markers.length ?? 0) > 0) {
        const next = formatReadout(world, height, appliedEdit);
        if (
          next.markers.length ||
          next.text !== lastReadout?.text ||
          next.scale.label !== lastReadout.scale.label ||
          next.edit !== lastReadout.edit
        ) {
          report(next);
          lastReadout = next;
        }
        changed = false;
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return (input) => {
    switch (input.type) {
      case 'resize': {
        const { width } = input;
        height = input.height;
        changed = true;
        // Fit the drawing buffer within 1080p in either orientation.
        const ratio = Math.min(
          input.ratio,
          1920 / Math.max(width, height),
          1080 / Math.min(width, height)
        );
        canvas.width = Math.max(1, Math.round(width * ratio));
        canvas.height = Math.max(1, Math.round(height * ratio));
        // Keep each dither block at least two render pixels wide, even on a 4K display.
        renderer.cssWidth = Math.min(width, canvas.width);
        renderer.cssHeight = Math.min(height, canvas.height);
        break;
      }
      case 'visibility':
        hidden = input.hidden;
        break;
      case 'turn':
        camera.turn(input.theta, input.phi);
        break;
      case 'zoomTo':
        camera.zoomTo(input.level);
        changed = true;
        break;
      case 'zoom':
        camera.zoom(input.amount);
        break;
      case 'zoomDirection':
        camera.setZoomDirection(input.direction);
        break;
      case 'speed':
        timeActions(world).setSpeed(input.speed);
        break;
      case 'particles':
        counts = { ...counts, ...input.counts };
        requestedEdit = input.edit;
        break;
      case 'placing':
        world.get(OrbitCamera)!.placing = input.active;
        break;
      case 'spawn': {
        const camera = world.get(OrbitCamera)!;
        (spawns ??= []).push({
          mass: input.mass,
          infall: input.infall,
          around: camera.focusId,
          offset: placementOffset(camera, input.x, input.y),
        });
        break;
      }
      case 'focus':
        world.get(OrbitCamera)!.focusId = input.id;
        changed = true;
        break;
      case 'cycleFocus':
        camera.cycleFocus(input.direction);
        changed = true;
        break;
      case 'darkMatter':
        spriteActions(world).toggleDarkMatter();
        break;
    }
  };
}
