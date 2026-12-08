import { R, type World } from 'koota';
import { DynamicDrawUsage, InstancedBufferAttribute, Matrix4 } from 'three';
import { Position } from '../../boids/traits';
import { ThreeScene } from './traits';

export function syncInstances(world: World) {
  const { mesh } = world.get(ThreeScene)!;
  const boids = world.query(R(Position));
  if (boids.length > mesh.instanceMatrix.count) {
    const capacity = Math.max(boids.length, mesh.instanceMatrix.count * 2);
    // WebGL releases the old instance buffer when the mesh is disposed.
    mesh.dispose();
    mesh.instanceMatrix = new InstancedBufferAttribute(new Float32Array(capacity * 16), 16).setUsage(
      DynamicDrawUsage
    );
  }
  const matrix = new Matrix4();
  // The flock moves in 3D and the view projects it onto the XY plane.
  boids.each(({ value: [x, y] }, _entity, index) => {
    mesh.setMatrixAt(index, matrix.makeTranslation(x, y, 0));
  });
  mesh.count = boids.length;
  mesh.instanceMatrix.needsUpdate = true;
}

export function renderScene(world: World) {
  const { renderer, scene, camera } = world.get(ThreeScene)!;
  renderer.render(scene, camera);
}
