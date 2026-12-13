import { cosmosActions } from '../../cosmos/actions';
import { createWorld } from '../../world';
import { spriteActions } from './actions';
import { createCamera } from './camera';
import { attachCameraControls } from './controls';
import { mountPanel } from './panel';
import { createRenderer } from './renderer';
import { schedule } from './schedule';
import { shadeSprites, uploadSprites } from './systems';
import { Frame, OrbitCamera, WebGPURenderer } from './traits';

const world = createWorld();
cosmosActions(world).initialize();
spriteActions(world).attach();

const canvas = document.createElement('canvas');
document.getElementById('app')!.appendChild(canvas);
const renderer = await createRenderer(canvas);
// Dark matter emits no light, so it stays hidden until asked for
renderer.layers.darkMatter.visible = false;
world.add(WebGPURenderer(renderer), OrbitCamera(createCamera()), Frame);
attachCameraControls(world, canvas);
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
