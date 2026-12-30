import {
  Buffer,
  Program,
  TYPES,
  type DRAW_MODES,
  type Renderer,
  type State,
  type UniformGroup,
} from 'pixi.js';
import { Camera, Material, Mesh3D, MeshGeometry3D, MeshShader } from 'pixi3d/pixi7';
import { createBirdShape, wingRootY } from '../paper-bird';
import { linearToSrgb } from './color-space';

class BirdShader extends MeshShader {
  // Dynamic buffers with one element per bird.
  readonly buffers = {
    position: new Buffer(undefined, false),
    velocity: new Buffer(undefined, false),
    color: new Buffer(undefined, false),
  };

  constructor(clock: UniformGroup) {
    // The instance index and derivatives need GLSL 3.
    const vertex = `#version 300 es
      in vec3 a_Position;
      in vec3 a_Center;
      in vec3 a_Velocity;
      in vec3 a_Color;
      uniform mat4 u_ViewProjection;
      uniform float u_Time;
      out vec3 v_Offset;
      out vec3 v_Color;

      float wingAngle(float bird) {
        float glide = 3.0 + 2.0 * fract(bird * 0.4142);
        float beatDuration = 0.7;
        float cycle = glide + 2.0 * beatDuration;
        float t = mod(u_Time + fract(bird * 0.618) * cycle, cycle);
        float glideAngle = 0.18;
        if (t < glide) return glideAngle;

        // Lift slowly, sweep down, then ease back into the glide pose.
        float beat = fract((t - glide) / beatDuration);
        float angle = mix(glideAngle, 1.0, smoothstep(0.0, 0.5, beat));
        angle = mix(angle, -0.42, smoothstep(0.5, 0.78, beat));
        return mix(angle, glideAngle, smoothstep(0.78, 1.0, beat));
      }

      void main() {
        vec3 p = a_Position;
        float span = abs(p.y) - ${wingRootY};
        if (span > 0.0) {
          float angle = wingAngle(float(gl_InstanceID));
          p.y += sign(p.y) * span * (cos(angle) - 1.0);
          p.z += span * sin(angle);
        }

        // The flock moves in 3D and the view projects it onto the XY plane.
        float speed = length(a_Velocity.xy);
        vec2 forward = speed > 0.0 ? a_Velocity.xy / speed : vec2(1.0, 0.0);
        vec2 side = vec2(-forward.y, forward.x);
        v_Offset = vec3(p.x * forward + p.y * side, p.z);
        v_Color = a_Color;
        gl_Position = u_ViewProjection * vec4(a_Center.xy + v_Offset.xy, v_Offset.z, 1.0);
      }
    `;
    const fragment = `#version 300 es
      precision highp float;
      in vec3 v_Offset;
      in vec3 v_Color;
      out vec4 fragColor;
      ${linearToSrgb}

      void main() {
        // The slope of each paper fold gives it a flat normal.
        vec3 normal = normalize(cross(dFdx(v_Offset), dFdy(v_Offset)));
        float sunlight = max(0.0, dot(normal, normalize(vec3(-2.0, 3.0, 3.0))));
        float light = (1.4 + 2.2 * sunlight) / 3.14159265;
        fragColor = vec4(linearToSrgb(v_Color * light), 1.0);
      }
    `;
    super(Program.from(vertex, fragment), { clock });
  }

  // Pixi3D stores the geometry it creates for a shader under this name.
  get name() {
    return 'bird-shader';
  }

  createShaderGeometry(geometry: MeshGeometry3D) {
    const { position, velocity, color } = this.buffers;
    const { FLOAT } = TYPES;
    return super
      .createShaderGeometry(geometry, true)
      .addAttribute('a_Center', position, 3, false, FLOAT, undefined, undefined, true)
      .addAttribute('a_Velocity', velocity, 3, false, FLOAT, undefined, undefined, true)
      .addAttribute('a_Color', color, 3, false, FLOAT, undefined, undefined, true);
  }

  // Pixi3D counts the instance objects of a mesh. The birds are counted by their buffer instead.
  render({ geometry }: Mesh3D, renderer: Renderer, state: State, drawMode: DRAW_MODES) {
    const count = this.buffers.position.data.length / 3;
    if (count === 0) return;
    if (!geometry.hasShaderGeometry(this, true)) geometry.addShaderGeometry(this, true);
    renderer.shader.bind(this);
    renderer.state.set(state);
    renderer.geometry.bind(geometry.getShaderGeometry(this), this);
    renderer.geometry.draw(drawMode, undefined, undefined, count);
  }
}

class BirdMaterial extends Material {
  readonly shader: BirdShader;

  constructor(clock: UniformGroup) {
    super();
    this.shader = new BirdShader(clock);
  }

  createShader() {
    return this.shader;
  }

  updateUniforms(_mesh: Mesh3D, { uniforms }: MeshShader) {
    uniforms.u_ViewProjection = Camera.main.viewProjection.array;
  }
}

// Gathers the rows of every table, since PixiJS uploads a buffer from a single array.
export function createBirdArrays(capacity: number) {
  return {
    capacity,
    position: new Float32Array(capacity * 3),
    velocity: new Float32Array(capacity * 3),
  };
}

export function createBirds(clock: UniformGroup) {
  const { vertices, indices } = createBirdShape();
  const geometry = Object.assign(new MeshGeometry3D(), {
    positions: { buffer: vertices },
    indices: { buffer: indices },
  });
  const material = new BirdMaterial(clock);
  return {
    mesh: new Mesh3D(geometry, material),
    buffers: material.shader.buffers,
    arrays: createBirdArrays(0),
  };
}
