import { R, type World } from 'koota';
import { Color, ParticleCycle, Position, Size } from '../../particles/traits';
import { createPointGeometry } from './points';
import { ThreeScene } from './traits';

export function syncPoints(world: World) {
  const { points, renderer } = world.get(ThreeScene)!;
  const { limit } = world.get(ParticleCycle)!;
  if (points.geometry.attributes.size?.count !== limit) {
    points.geometry.dispose();
    points.geometry = createPointGeometry(limit);
  }
  const { position, size, color } = points.geometry.attributes;
  const particles = world.query(R(Position, Size, Color));

  // Each column is already in its attribute's layout, so a table copies over in three blocks.
  world.defer(() => {
    for (const [positions, sizes, colors, { offset, count }] of particles.tables()) {
      position.array.set(positions.value.subarray(0, count * 3), offset * 3);
      size.array.set(sizes.value.subarray(0, count), offset);
      color.array.set(colors.rgba.subarray(0, count * 4), offset * 4);
    }
  });

  points.geometry.setDrawRange(0, particles.length);
  position.needsUpdate = true;
  size.needsUpdate = true;
  color.needsUpdate = true;
  points.material.uniforms.pixelRatio.value = renderer.getPixelRatio();
}

export function renderScene(world: World) {
  const { renderer, scene, camera } = world.get(ThreeScene)!;
  renderer.render(scene, camera);
}
