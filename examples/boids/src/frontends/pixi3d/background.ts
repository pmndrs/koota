import { Geometry, Mesh, Shader, type UniformGroup } from 'pixi.js';
import { getBackgroundColors } from '../colors';
import { linearToSrgb } from './color-space';

export function createBackground(clock: UniformGroup) {
  const { plum, violet, rose, lilac } = getBackgroundColors();
  const vertex = `
    attribute vec2 a_UV;
    // PixiJS provides the projection from pixels to clip space.
    uniform mat3 projectionMatrix;
    uniform float u_Time;
    varying vec2 v_VioletOffset;
    varying vec2 v_RoseOffset;

    void main() {
      float t = u_Time * 0.12;
      vec2 violetCenter = vec2(0.40 + 0.29 * sin(t), 0.62 + 0.22 * cos(t * 0.8));
      vec2 roseCenter = vec2(0.61 + 0.27 * cos(t * 0.7), 0.40 + 0.25 * sin(t * 0.9));
      float aspect = abs(projectionMatrix[1][1] / projectionMatrix[0][0]);
      vec2 scale = vec2(aspect, 1.0) / max(aspect, 1.0);
      v_VioletOffset = (a_UV - violetCenter) * scale;
      v_RoseOffset = (a_UV - roseCenter) * scale;
      gl_Position = vec4(a_UV * 2.0 - 1.0, 0.0, 1.0);
    }
  `;
  const fragment = `
    precision highp float;
    uniform vec3 u_Plum, u_Violet, u_Rose, u_Lilac;
    varying vec2 v_VioletOffset;
    varying vec2 v_RoseOffset;
    ${linearToSrgb}

    float field(vec2 offset) {
      return 1.0 - smoothstep(0.0, 1.0, dot(offset, offset));
    }

    void main() {
      float cool = field(v_VioletOffset * vec2(1.45, 2.2));
      float warm = field(v_RoseOffset * vec2(1.85, 1.6));
      vec3 color = mix(u_Plum, u_Violet, cool);
      color = mix(color, u_Rose, warm);
      color = mix(color, u_Lilac, cool * warm);
      float dither = fract(dot(gl_FragCoord.xy, vec2(0.75487766, 0.56984029))) - 0.5;
      gl_FragColor = vec4(linearToSrgb(color) + dither / 255.0, 1.0);
    }
  `;
  const shader = Shader.from(vertex, fragment, {
    clock,
    u_Plum: plum,
    u_Violet: violet,
    u_Rose: rose,
    u_Lilac: lilac,
  });
  // One triangle covers the viewport, with UVs measured from the lower left.
  const geometry = new Geometry().addAttribute('a_UV', [0, 0, 2, 0, 0, 2], 2);
  return new Mesh(geometry, shader);
}
