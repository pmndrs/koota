import { Global, R, system } from 'koota';
import { Color, ParticleCycle, Position, Size } from '../../particles/traits';
import { createPointGeometry } from './points';
import { ThreeScene } from './traits';

export const syncPoints = system((world) => {
  const { points, renderer } = world.get(ThreeScene)!;
  const { limit } = world.get(ParticleCycle)!;
  if (points.geometry.attributes.size?.count !== limit) {
    points.geometry.dispose();
    points.geometry = createPointGeometry(limit);
  }
  const { position, size, color } = points.geometry.attributes;
  const particles = world.query(R(Position, Size, Color));

  // Each column is already in its attribute's layout, so a table copies over in three blocks.
  for (const { table, offset } of particles.tables()) {
    const [positions, sizes, colors] = table.columns;
    position.array.set(positions.value.subarray(0, table.count * 3), offset * 3);
    size.array.set(sizes.value.subarray(0, table.count), offset);
    color.array.set(colors.rgba.subarray(0, table.count * 4), offset * 4);
  }

  points.geometry.setDrawRange(0, particles.length);
  position.needsUpdate = true;
  size.needsUpdate = true;
  color.needsUpdate = true;
  points.material.uniforms.pixelRatio.value = renderer.getPixelRatio();
});

export const renderScene = system((world) => {
  world.query(R(Global(ThreeScene))).each(({ renderer, scene, camera }) => {
    renderer.render(scene, camera);
  });
});
