import { fpsActions } from '@examples/fps';
import { createDevtools } from 'koota/devtools';
import { CircleGeometry, InstancedMesh, MeshBasicMaterial } from 'three';
import { bodyActions } from '../../bodies/actions';
import { BODY_COUNT } from '../../bodies/config';
import { createWorld } from '../../world';
import { attachPointer } from '../pointer';
import { meshActions } from './actions';
import { createScene } from './scene';
import { renderFrame } from './schedule';
import { ThreeScene } from './traits';

const world = createWorld();
const view = createScene();
world.add(ThreeScene(view));
bodyActions(world).initialize();

const mesh = new InstancedMesh(new CircleGeometry(1, 12), new MeshBasicMaterial(), BODY_COUNT + 200);
meshActions(world).setMesh(mesh);
view.scene.add(mesh);

const app = document.getElementById('app')!;
app.append(view.renderer.domElement);
attachPointer(world, view.renderer.domElement);
fpsActions(world).mount(app);
if (import.meta.env.DEV) createDevtools(world);

function frame(now: number) {
  renderFrame(world, now);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
