import { fpsActions } from '@examples/fps';
import { createDevtools } from 'koota/devtools';
import { boidActions } from '../../boids/actions';
import { createWorld } from '../../world';
import { mountControls } from '../controls';
import { attachPointer } from '../pointer';
import { createScene } from './scene';
import { renderFrame } from './schedule';
import { ThreeScene } from './traits';

const world = createWorld();
const view = createScene(world);
world.add(ThreeScene(view));
boidActions(world).initialize();

const app = document.getElementById('app')!;
app.append(view.renderer.domElement);
attachPointer(world, view.renderer.domElement);
mountControls(world, app);
fpsActions(world).mount(app);
if (import.meta.env.DEV) createDevtools(world);

function frame(now: number) {
  renderFrame(world, now);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
