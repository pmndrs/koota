import { Pace } from '../../time/traits';
import { createWorld } from '../../world';
import { createCamera } from './camera';
import { attachCameraControls } from './controls';
import { mountPanel } from './panel';
import { createRenderer } from './renderer';
import { schedule } from './schedule';
import type { FrameRequest, FrameResponse } from './simulation-worker';
import { present } from './snapshot';
import { Brightness, Frame, OrbitCamera, WebGPURenderer } from './traits';

const world = createWorld();
const simulation = new Worker(new URL('./simulation-worker.ts', import.meta.url), { type: 'module' });

const canvas = document.createElement('canvas');
document.getElementById('app')!.appendChild(canvas);
const renderer = await createRenderer(canvas);
// Dark matter emits no light, so it stays hidden until asked for
renderer.layers.darkMatter.visible = false;
world.add(WebGPURenderer(renderer), OrbitCamera(createCamera()), Frame, Brightness);
attachCameraControls(world, canvas);
mountPanel(world);

function resize() {
  const ratio = Math.min(window.devicePixelRatio, 2);
  canvas.width = Math.floor(window.innerWidth * ratio);
  canvas.height = Math.floor(window.innerHeight * ratio);
}
resize();
window.addEventListener('resize', resize);

// Send at most one request at a time. While the worker owns the buffer, keep drawing
// the last completed upload and responding to camera input.
let data: Float32Array<ArrayBuffer> | undefined = new Float32Array(0);
simulation.onmessage = ({ data: reply }: MessageEvent<FrameResponse>) => {
  if (reply.frame) present(world, reply.frame);
  world.set(Pace, { rate: reply.rate });
  data = reply.data;
};

function frame(now: number) {
  for (const system of schedule) system(world, now);
  if (data) {
    const request: FrameRequest = {
      now,
      data,
      speed: world.get(Pace)!.speed,
      visible: renderer.layers.darkMatter.visible,
    };
    simulation.postMessage(request, [data.buffer]);
    data = undefined;
  }
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
