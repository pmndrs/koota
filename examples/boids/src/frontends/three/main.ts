import { fpsActions } from '@examples/fps';
import { boidActions } from '../../boids/actions';
import { createWorld } from '../../world';
import { mountControls } from '../controls';
import { attachPointer } from '../pointer';
import { createScene } from './scene';
import { schedule } from './schedule';
import { ThreeScene } from './traits';

const world = createWorld();
const view = createScene(world);
world.add(ThreeScene(view));
boidActions(world).initialize();

const app = document.getElementById('app')!;
app.append(view.renderer.domElement);
attachPointer(world, view.renderer.domElement, view.viewHeight);
mountControls(world, app);
fpsActions(world).mount(app);

function frame(now: number) {
  for (const system of schedule) system(world, now);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
