import {
  BufferAttribute,
  BufferGeometry,
  InstancedBufferAttribute,
  MeshLambertMaterial,
  type Uniform,
} from 'three';
import { createBirdColors } from '../colors';
import { createBirdShape, wingRootY } from '../paper-bird';

export function createBirdGeometry() {
  const { vertices, indices } = createBirdShape();
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(vertices, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}

export function createBirdMaterial(wingTime: Uniform<number>) {
  const material = new MeshLambertMaterial({ flatShading: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wingTime = wingTime;
    shader.vertexShader =
      `uniform float wingTime;

      float wingAngle(float bird) {
        float glide = 3.0 + 2.0 * fract(bird * 0.4142);
        float beatDuration = 0.7;
        float cycle = glide + 2.0 * beatDuration;
        float t = mod(wingTime + fract(bird * 0.618) * cycle, cycle);
        float glideAngle = 0.18;
        if (t < glide) return glideAngle;

        // Lift slowly, sweep down, then ease back into the glide pose.
        float beat = fract((t - glide) / beatDuration);
        float angle = mix(glideAngle, 1.0, smoothstep(0.0, 0.5, beat));
        angle = mix(angle, -0.42, smoothstep(0.5, 0.78, beat));
        return mix(angle, glideAngle, smoothstep(0.78, 1.0, beat));
      }
      ` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
      float span = abs(position.y) - ${wingRootY};
      if (span > 0.0) {
        float angle = wingAngle(float(gl_InstanceID));
        transformed.y += sign(position.y) * span * (cos(angle) - 1.0);
        transformed.z += span * sin(angle);
      }`
      );
  };
  return material;
}

export function createBirdColorAttribute(capacity: number) {
  return new InstancedBufferAttribute(createBirdColors(capacity), 3);
}
