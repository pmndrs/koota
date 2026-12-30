import { Color, Cubemap, ImageBasedLighting, Light, LightType } from 'pixi3d/pixi7';
import { Quaternion, Vector3 } from 'three';
import { setRotation } from './rotation';

/** Lights every surface evenly. Pixi3D has no ambient light, so it surrounds the scene in gray. */
export function createAmbientLight(intensity: number) {
  // The shader decodes the color from sRGB.
  const gray = intensity ** (1 / 2.2);
  return new ImageBasedLighting(
    Cubemap.fromColors(new Color(gray, gray, gray)),
    Cubemap.fromColors(new Color(0, 0, 0))
  );
}

/** Creates a light that shines from a position toward the origin. */
export function createDirectionalLight(from: Vector3, intensity: number) {
  const light = new Light();
  light.type = LightType.directional;
  // The shader spreads the light over a hemisphere, which divides it by pi.
  light.intensity = intensity * Math.PI;
  // A light shines along its z axis.
  const back = new Vector3(0, 0, -1);
  setRotation(light, new Quaternion().setFromUnitVectors(back, from.clone().normalize()));
  return light;
}
