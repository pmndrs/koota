import { R, type World } from 'koota';
import { DynamicDrawUsage, InstancedBufferAttribute, Matrix4 } from 'three';
import { Position, Velocity } from '../../boids/traits';
import { Time } from '../../time/traits';
import { createBirdColorAttribute } from './paper-bird';
import { ThreeScene } from './traits';

export function syncInstances(world: World) {
  const { mesh } = world.get(ThreeScene)!;
  const boids = world.query(R(Position, Velocity));
  if (boids.length > mesh.instanceMatrix.count) {
    const capacity = Math.max(boids.length, mesh.instanceMatrix.count * 2);
    // WebGL releases the old instance buffers when the mesh is disposed.
    mesh.dispose();
    mesh.instanceMatrix = new InstancedBufferAttribute(new Float32Array(capacity * 16), 16).setUsage(
      DynamicDrawUsage
    );
    mesh.instanceColor = createBirdColorAttribute(capacity);
  }
  const matrix = new Matrix4();
  // The flock moves in 3D and the view projects it onto the XY plane.
  // A table's offset counts the rows of the tables before it, so it is the first instance to fill.
  world.defer(() => {
    for (const [position, velocity, { offset, count }] of boids.tables()) {
      for (let row = 0; row < count; row++) {
        const i = row * 3;
        matrix
          .makeRotationZ(Math.atan2(velocity.value[i + 1], velocity.value[i]))
          .setPosition(position.value[i], position.value[i + 1], 0);
        mesh.setMatrixAt(offset + row, matrix);
      }
    }
  });
  mesh.count = boids.length;
  mesh.instanceMatrix.needsUpdate = true;
}

export function renderScene(world: World) {
  const { renderer, scene, camera, time } = world.get(ThreeScene)!;
  time.value = world.get(Time)!.current / 1000;
  renderer.render(scene, camera);
}
