import { initStats } from '@examples/app-tools';
import { CircleGeometry, InstancedMesh, MeshBasicMaterial } from 'three';
import { BODY_COUNT, bodyActions, createWorld, MAX_RADIUS, runSchedule } from '../../index';
import { frontendActions } from '../actions';
import { syncInstances } from '../systems';
import { createScene } from './scene';

const world = createWorld();
bodyActions(world).initialize();

const { setMesh, spawnAtPointer } = frontendActions(world);
const frustumSize = 8000;
const { renderer, camera, scene } = createScene(frustumSize);
document.getElementById('app')!.appendChild(renderer.domElement);

const mesh = new InstancedMesh(
  new CircleGeometry(MAX_RADIUS / 1.5, 12),
  new MeshBasicMaterial(),
  BODY_COUNT + 200
);
setMesh(mesh);
scene.add(mesh);
renderer.compile(scene, camera);

const { updateStats, measure, create } = initStats({ Bodies: () => BODY_COUNT });
create();

let isPointerDown = false;

renderer.domElement.addEventListener('pointerdown', (event) => {
  isPointerDown = true;
  spawnAtPointer(event, frustumSize);
});
renderer.domElement.addEventListener('pointermove', (event) => {
  if (isPointerDown) spawnAtPointer(event, frustumSize);
});
renderer.domElement.addEventListener('pointerup', () => {
  isPointerDown = false;
});
renderer.domElement.addEventListener('pointerout', () => {
  isPointerDown = false;
});

async function frame() {
  await measure(() => {
    runSchedule(world);
    syncInstances(world);
    renderer.render(scene, camera);
    updateStats();
  });
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
