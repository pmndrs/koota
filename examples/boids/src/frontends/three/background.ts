import { Mesh, PlaneGeometry, ShaderMaterial, type Uniform } from 'three';
import { getBackgroundColors } from '../colors';

export function createBackground(time: Uniform<number>) {
  const { plum, violet, rose, lilac } = getBackgroundColors();
  const material = new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    dithering: true,
    uniforms: {
      time,
      plum: { value: plum },
      violet: { value: violet },
      rose: { value: rose },
      lilac: { value: lilac },
    },
    vertexShader: `
      uniform float time;
      varying vec2 violetOffset;
      varying vec2 roseOffset;

      void main() {
        float t = time * 0.12;
        vec2 violetCenter = vec2(0.40 + 0.29 * sin(t), 0.62 + 0.22 * cos(t * 0.8));
        vec2 roseCenter = vec2(0.61 + 0.27 * cos(t * 0.7), 0.40 + 0.25 * sin(t * 0.9));
        float aspect = projectionMatrix[1][1] / projectionMatrix[0][0];
        vec2 scale = vec2(aspect, 1.0) / max(aspect, 1.0);
        violetOffset = (uv - violetCenter) * scale;
        roseOffset = (uv - roseCenter) * scale;
        gl_Position = vec4(position.xy, 1.0, 1.0);
      }
    `,
    fragmentShader: `
      #include <common>
      #include <dithering_pars_fragment>
      uniform vec3 plum, violet, rose, lilac;
      varying vec2 violetOffset;
      varying vec2 roseOffset;

      float field(vec2 offset) {
        return 1.0 - smoothstep(0.0, 1.0, dot(offset, offset));
      }

      void main() {
        float cool = field(violetOffset * vec2(1.45, 2.2));
        float warm = field(roseOffset * vec2(1.85, 1.6));
        vec3 color = mix(plum, violet, cool);
        color = mix(color, rose, warm);
        color = mix(color, lilac, cool * warm);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
        #include <dithering_fragment>
      }
    `,
  });
  const background = new Mesh(new PlaneGeometry(2, 2), material);
  background.frustumCulled = false;
  background.renderOrder = -1;
  return background;
}
