import { initStats } from '@examples/app-tools';
import { CircleGeometry, InstancedMesh, MeshBasicMaterial } from 'three';
import { BODY_COUNT, createGalaxyWorld, MAX_RADIUS, stepGalaxy } from '../main';
import { createRepulsorInput } from './pointer';
import { createScene } from './scene';
import { initializeInstances, stepGalaxyView } from './schedule';
import './styles.css';

const world = createGalaxyWorld();
const frustumSize = 8000;
const { renderer, camera, scene } = createScene(frustumSize);
document.getElementById('app')!.appendChild(renderer.domElement);

const mesh = new InstancedMesh(
  new CircleGeometry(MAX_RADIUS / 1.5, 12),
  new MeshBasicMaterial(),
  BODY_COUNT + 200
);
initializeInstances(mesh);
scene.add(mesh);
renderer.compile(scene, camera);

const { updateStats, measure, create } = initStats({ Bodies: () => BODY_COUNT });
create();

const spawnAtPointer = createRepulsorInput(world, frustumSize);
let isPointerDown = false;

renderer.domElement.addEventListener('pointerdown', (event) => {
  isPointerDown = true;
  spawnAtPointer(event);
});
renderer.domElement.addEventListener('pointermove', (event) => {
  if (isPointerDown) spawnAtPointer(event);
});
renderer.domElement.addEventListener('pointerup', () => {
  isPointerDown = false;
});
renderer.domElement.addEventListener('pointerout', () => {
  isPointerDown = false;
});

let last: number | undefined;

async function frame(now: number) {
  const delta = (now - (last ?? now)) / 1000;
  last = now;

  await measure(() => {
    stepGalaxy(world, delta);
    stepGalaxyView(world, mesh);
    renderer.render(scene, camera);
    updateStats();
  });
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
