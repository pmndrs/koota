import { cosmosActions } from '../../cosmos/actions';
import { createWorld } from '../../world';
import { spriteActions } from '../sprites';
import { createCamera } from './camera';
import { mountPanel } from './panel';
import { createRenderer } from './renderer';
import { schedule } from './schedule';
import { shadeSprites, uploadSprites } from './systems';
import { Frame, OrbitCamera, Pace, WebGPURenderer } from './traits';

const world = createWorld();
cosmosActions(world).initialize();
spriteActions(world).attach();

const canvas = document.createElement('canvas');
document.getElementById('app')!.appendChild(canvas);
const renderer = await createRenderer(canvas);
// Dark matter emits no light, so it stays hidden until asked for
renderer.layers.darkMatter.visible = false;
world.add(
  WebGPURenderer(renderer),
  OrbitCamera(createCamera(canvas)),
  Frame({ now: performance.now() }),
  Pace
);
mountPanel(world);

function resize() {
  const ratio = Math.min(window.devicePixelRatio, 2);
  canvas.width = Math.floor(window.innerWidth * ratio);
  canvas.height = Math.floor(window.innerHeight * ratio);
}
resize();
window.addEventListener('resize', resize);

function frame(now: number) {
  for (const system of schedule) system(world, now);
  requestAnimationFrame(frame);
}

// The first frame draws the cosmos as it was made
shadeSprites(world);
uploadSprites(world);
requestAnimationFrame(frame);
