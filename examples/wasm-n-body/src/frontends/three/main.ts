import { fpsActions, drawFps, updateFps } from '@examples/fps';
import { init, schedule, world } from '../../bodies';
import { camera, frustumSize, renderer, Three } from './renderer';
import './styles.css';
import { init as initView } from './systems/init';
import { render } from './systems/render';
import { spawnRepulsor } from './systems/spawn-repulsor';
import { syncThreeObjects } from './systems/sync-three-objects';

function onWindowResize() {
  const aspect = window.innerWidth / window.innerHeight;
  const frustumSize = camera.userData.frustumSize;

  camera.left = (-frustumSize * aspect) / 2;
  camera.right = (frustumSize * aspect) / 2;
  camera.top = frustumSize / 2;
  camera.bottom = -frustumSize / 2;
  camera.updateProjectionMatrix();

  renderer.setSize(window.innerWidth, window.innerHeight);

  camera.userData.aspect = aspect;
}

window.addEventListener('resize', onWindowResize);

// Camera position
camera.position.set(0, 0, 100);
camera.lookAt(0, 0, 0);

world.add(Three);
init({ world });
initView({ world });

fpsActions(world).mount(document.body);

// Run the simulation
function main() {
  const ctx = { world };
  schedule(ctx);
  syncThreeObjects(ctx);
  render(ctx);
  updateFps(world);
  drawFps(world);
  requestAnimationFrame(main);
}

requestAnimationFrame(main);

// Pointer events for spawning repulsors.
let isPointerDown = false;

renderer.domElement.addEventListener('pointerdown', (e) => {
  isPointerDown = true;
  spawnRepulsor(e, frustumSize);
});

renderer.domElement.addEventListener('pointermove', (e) => {
  if (isPointerDown) {
    spawnRepulsor(e, frustumSize);
  }
});

renderer.domElement.addEventListener('pointerup', () => {
  isPointerDown = false;
});

renderer.domElement.addEventListener('pointerout', () => {
  isPointerDown = false;
});
