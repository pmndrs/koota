import { Buffer, DRAW_MODES, Geometry, Program, TYPES } from 'pixi.js';
import { Camera, Material, Mesh3D, MeshGeometry3D, MeshShader } from 'pixi3d/pixi7';

class PointShader extends MeshShader {
  // Dynamic buffers, each with the layout of the particle column it is filled from.
  readonly buffers = {
    position: new Buffer(undefined, false),
    size: new Buffer(undefined, false),
    color: new Buffer(undefined, false),
  };

  constructor() {
    const vertex = `
      attribute vec3 a_Position;
      attribute float a_Size;
      attribute vec4 a_Color;
      uniform mat4 u_View;
      uniform mat4 u_Projection;
      uniform float u_PixelRatio;
      varying vec3 v_Color;
      varying vec2 v_Axis;
      varying float v_HalfWidth;

      void main() {
        // Depth offsets each piece's starting angle, and travel turns it.
        float spin = a_Position.z + 0.025 * a_Position.x + 0.035 * a_Position.y;
        v_Axis = vec2(cos(spin), sin(spin));
        float face = abs(cos(spin + a_Position.z));
        v_HalfWidth = mix(0.08, 0.26, face);
        v_Color = a_Color.rgb * mix(0.62, 1.0, face);
        vec4 viewPosition = u_View * vec4(a_Position, 1.0);
        gl_PointSize = a_Size * u_PixelRatio * (250.0 / -viewPosition.z);
        gl_Position = u_Projection * viewPosition;
      }
    `;
    const fragment = `
      varying vec3 v_Color;
      varying vec2 v_Axis;
      varying float v_HalfWidth;

      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float along = dot(p, v_Axis);
        float across = dot(p, vec2(-v_Axis.y, v_Axis.x));
        if (abs(along) > 0.42 || abs(across) > v_HalfWidth) discard;
        gl_FragColor = vec4(v_Color, 1.0);
      }
    `;
    super(Program.from(vertex, fragment));
  }

  // Pixi3D stores the geometry it creates for a shader under this name.
  get name() {
    return 'point-shader';
  }

  createShaderGeometry() {
    const { position, size, color } = this.buffers;
    return new Geometry()
      .addAttribute('a_Position', position, 3)
      .addAttribute('a_Size', size, 1)
      .addAttribute('a_Color', color, 4, true, TYPES.UNSIGNED_BYTE);
  }
}

class PointMaterial extends Material {
  readonly shader = new PointShader();
  drawMode = DRAW_MODES.POINTS;

  createShader() {
    return this.shader;
  }

  updateUniforms(_mesh: Mesh3D, { uniforms }: MeshShader) {
    const { view, projection, renderer } = Camera.main;
    uniforms.u_View = view.array;
    uniforms.u_Projection = projection.array;
    uniforms.u_PixelRatio = renderer.resolution;
  }
}

// Gathers the rows of every table, since PixiJS uploads a buffer from a single array.
export function createPointArrays(capacity: number) {
  return {
    capacity,
    position: new Float32Array(capacity * 3),
    size: new Float32Array(capacity),
    color: new Uint8Array(capacity * 4),
  };
}

export function createPoints() {
  const material = new PointMaterial();
  return {
    // The shader supplies all of the geometry.
    mesh: new Mesh3D(new MeshGeometry3D(), material),
    buffers: material.shader.buffers,
    arrays: createPointArrays(0),
  };
}
