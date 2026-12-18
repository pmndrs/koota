import { fpsActions, drawFps, updateFps } from '@examples/fps';
import { frame } from '@koota/wasm';
import { actions, CONFIG, simulate, world } from '../../flock';
import { camera, renderer, Three } from './renderer';
import './styles.css';
import { init } from './systems/init';
import { render } from './systems/render';
import { syncThreeObjects } from './systems/sync-three-objects';

// Camera position
camera.position.set(0, 0, 100);
camera.lookAt(0, 0, 0);

function updateAvoidEdgesDistance() {
  const distance = camera.position.z;
  const vFov = (camera.fov * Math.PI) / 180;
  const visibleHeight = 2 * distance * Math.tan(vFov / 2);
  const visibleWidth = visibleHeight * camera.aspect;
  // Use the smaller dimension with some padding
  CONFIG.avoidEdgesMaxDistance = (Math.min(visibleWidth, visibleHeight) / 2) * 0.9;
}

function onWindowResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  updateAvoidEdgesDistance();
}

window.addEventListener('resize', onWindowResize);
updateAvoidEdgesDistance();

// Add view systems after the simulation
const update = frame(simulate, syncThreeObjects);

// Add Three resources to the world
world.add(Three);

fpsActions(world).mount(document.body);

// Init the scene
init({ world });

// Spawn the initial boids
const { spawnBoid } = actions(world);
for (let i = 0; i < CONFIG.initialCount; i++) {
  spawnBoid();
}

// Run the simulation
function main() {
  update({ world });
  render({ world });
  updateFps(world);
  drawFps(world);
  requestAnimationFrame(main);
}

requestAnimationFrame(main);
