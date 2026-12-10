import type { World } from 'koota';
import { BodyBuffer } from '../../graphics/traits';
import { InstancedMesh, ThreeScene } from './traits';

export function syncInstances(world: World) {
  const mesh = world.get(InstancedMesh);
  if (!mesh) return;
  mesh.count = world.get(BodyBuffer)!.count;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor!.needsUpdate = true;
}

export function renderScene(world: World) {
  const { renderer, scene, camera } = world.get(ThreeScene)!;
  renderer.render(scene, camera);
}
