import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  MeshLambertMaterial,
  type Uniform,
} from 'three';

const wingRootY = 0.32;

export function createBirdGeometry() {
  const geometry = new BufferGeometry();
  // The raised spine points along +X. The shoulders and hips form each wing's hinge.
  const vertices = [
    [1.6, 0, 0.3], // Beak
    [-1.35, 0, 0.2], // Tail
    [0.65, wingRootY, 0], // Left shoulder
    [-0.55, wingRootY, 0], // Left hip
    [-1.05, 2, 0], // Left wingtip
    [0.65, -wingRootY, 0], // Right shoulder
    [-0.55, -wingRootY, 0], // Right hip
    [-1.05, -2, 0], // Right wingtip
  ];
  const faces = [
    [0, 2, 3],
    [0, 3, 1], // Left body
    [2, 4, 3], // Left wing
    [0, 6, 5],
    [0, 1, 6], // Right body
    [5, 6, 7], // Right wing
  ];
  geometry.setAttribute('position', new Float32BufferAttribute(vertices.flat(), 3));
  geometry.setIndex(faces.flat());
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

export function createBirdColors(capacity: number) {
  const palette = ['#ffccad', '#f5bccc', '#cbc0f6', '#aed9f0', '#b7e3cd'].map(
    (hex) => new Color(hex)
  );
  const colors = new Float32Array(capacity * 3);
  for (let i = 0; i < capacity; i++) {
    palette[i % palette.length].toArray(colors, i * 3);
  }
  return new InstancedBufferAttribute(colors, 3);
}
