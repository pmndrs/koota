import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Points,
  ShaderMaterial,
} from 'three';

export function createPointGeometry(positionSize: Float32Array, color: Uint8Array) {
  const vertices = new InterleavedBuffer(positionSize, 4).setUsage(DynamicDrawUsage);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new InterleavedBufferAttribute(vertices, 3, 0));
  geometry.setAttribute('size', new InterleavedBufferAttribute(vertices, 1, 3));
  geometry.setAttribute('color', new BufferAttribute(color, 4, true).setUsage(DynamicDrawUsage));
  return geometry;
}

export function createPoints() {
  const material = new ShaderMaterial({
    uniforms: { pixelRatio: { value: 1 } },
    vertexColors: true,
    vertexShader: `
      attribute float size;
      uniform float pixelRatio;
      varying vec3 vParticleColor;
      varying vec2 vAxis;
      varying float vHalfWidth;
      void main() {
        // Depth offsets each piece's starting angle, and travel turns it.
        float spin = position.z + 0.025 * position.x + 0.035 * position.y;
        vAxis = vec2(cos(spin), sin(spin));
        float face = abs(cos(spin + position.z));
        vHalfWidth = mix(0.08, 0.26, face);
        vParticleColor = color.rgb * mix(0.62, 1.0, face);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size * pixelRatio * (250.0 / -mvPosition.z);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      varying vec3 vParticleColor;
      varying vec2 vAxis;
      varying float vHalfWidth;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float along = dot(p, vAxis);
        float across = dot(p, vec2(-vAxis.y, vAxis.x));
        if (abs(along) > 0.42 || abs(across) > vHalfWidth) discard;
        gl_FragColor = vec4(vParticleColor, 1.0);
      }
    `,
  });
  const points = new Points(new BufferGeometry(), material);
  points.frustumCulled = false;
  return points;
}
