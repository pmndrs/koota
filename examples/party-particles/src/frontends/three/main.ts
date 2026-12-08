import { ParticleBuffer } from '../../graphics/traits';
import { particleActions } from '../../particles/actions';
import { mountUI } from '../../ui';
import { floor } from '../../viewport';
import { createWorld } from '../../world';
import { createScene } from './scene';
import { schedule } from './schedule';
import { ThreeScene } from './traits';

const world = createWorld({ floor });
const scene = createScene();
world.add(ParticleBuffer, ThreeScene(scene));
particleActions(world).initialize();

const app = document.getElementById('app')!;
app.append(scene.renderer.domElement);
const fps = mountUI(world, app);

function frame() {
  for (const system of schedule) system(world);
  fps.update();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
