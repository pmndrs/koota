import { fpsActions } from '@examples/fps';
import { createDevtools } from 'koota/devtools';
import { particleActions } from '../../particles/actions';
import { createWorld } from '../../world';
import { mountControls } from '../controls';
import { floor } from '../viewport';
import { createScene } from './scene';
import { renderFrame } from './schedule';
import { ThreeScene } from './traits';

const world = createWorld({ floor });
const scene = createScene();
world.add(ThreeScene(scene));
particleActions(world).initialize();

const app = document.getElementById('app')!;
app.append(scene.renderer.domElement);
mountControls(world, app);
fpsActions(world).mount(app);
if (import.meta.env.DEV) createDevtools(world);

function frame(now: number) {
  renderFrame(world, now);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
