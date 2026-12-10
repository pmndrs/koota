import type { World } from 'koota';
import { ParticleBuffer } from '../../graphics/traits';
import { createPointGeometry } from './points';
import { ThreeScene } from './traits';

export function syncPoints(world: World) {
  const { points, renderer } = world.get(ThreeScene)!;
  const { positionSize, color, count } = world.get(ParticleBuffer)!;
  if (points.geometry.attributes.size?.count !== positionSize.length / 4) {
    points.geometry.dispose();
    points.geometry = createPointGeometry(positionSize, color);
  }
  points.geometry.setDrawRange(0, count);
  // Position and size share one interleaved buffer.
  points.geometry.attributes.position.needsUpdate = true;
  points.geometry.attributes.color.needsUpdate = true;
  points.material.uniforms.pixelRatio.value = renderer.getPixelRatio();
}

export function renderScene(world: World) {
  const { renderer, scene, camera } = world.get(ThreeScene)!;
  renderer.render(scene, camera);
}
