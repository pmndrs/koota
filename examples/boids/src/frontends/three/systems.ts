import { Global, R, system } from 'koota';
import { DynamicDrawUsage, InstancedBufferAttribute, Matrix4 } from 'three';
import { Position, Velocity } from '../../boids/traits';
import { Time } from '../../time/traits';
import { createBirdColorAttribute } from './paper-bird';
import { ThreeScene } from './traits';

export const syncInstances = system((world) => {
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
  // The offset counts the rows of the tables before this one, so it is the first instance to fill.
  for (const { table, offset } of boids.tables()) {
    const [position, velocity] = table.columns;
    for (let row = 0; row < table.count; row++) {
      const i = row * 3;
      matrix
        .makeRotationZ(Math.atan2(velocity.value[i + 1], velocity.value[i]))
        .setPosition(position.value[i], position.value[i + 1], 0);
      mesh.setMatrixAt(offset + row, matrix);
    }
  }
  mesh.count = boids.length;
  mesh.instanceMatrix.needsUpdate = true;
});

export const renderScene = system((world) => {
  world.query(R(Global(ThreeScene, Time))).each(({ renderer, scene, camera, time }, { current }) => {
    time.value = current / 1000;
    renderer.render(scene, camera);
  });
});
