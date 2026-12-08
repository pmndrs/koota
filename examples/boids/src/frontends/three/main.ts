import { boidActions } from '../../boids/actions';
import { mountUI } from '../../ui';
import { createWorld } from '../../world';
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
const fps = mountUI(world, app);

function frame() {
  for (const system of schedule) system(world);
  fps.update();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
