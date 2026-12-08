import { CircleGeometry, InstancedMesh, MeshBasicMaterial } from 'three';
import { bodyActions } from '../../bodies/actions';
import { BODY_COUNT, MAX_RADIUS } from '../../bodies/config';
import { attachPointer } from '../../input/pointer';
import { mountUI } from '../../ui';
import { viewHeight } from '../../viewport';
import { createWorld } from '../../world';
import { meshActions } from './actions';
import { createScene } from './scene';
import { schedule } from './schedule';
import { ThreeScene } from './traits';

const world = createWorld();
const view = createScene(viewHeight);
world.add(ThreeScene(view));
bodyActions(world).initialize();

const mesh = new InstancedMesh(
  new CircleGeometry(MAX_RADIUS / 1.5, 12),
  new MeshBasicMaterial(),
  BODY_COUNT + 200
);
meshActions(world).setMesh(mesh);
view.scene.add(mesh);
view.renderer.compile(view.scene, view.camera);

const app = document.getElementById('app')!;
app.append(view.renderer.domElement);
attachPointer(world, view.renderer.domElement, viewHeight);
const fps = mountUI(app);

function frame() {
  for (const system of schedule) system(world);
  fps.update();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
