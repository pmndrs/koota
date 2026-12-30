import { DRAW_MODES, Program, State, TYPES, type RenderTexture, type Renderer } from 'pixi.js';
import {
  Material,
  MeshShader,
  type Mesh3D,
  type MeshGeometry3D,
  type RenderPass,
  type ShadowCastingLight,
  type StandardMaterial,
} from 'pixi3d/pixi7';
import { type BlockInstances, INSTANCE_SIZE } from './instances';

/** Runs a program written for Pixi3D's instances, but draws the rows of a buffer. */
class BlockShader extends MeshShader {
  private instances: BlockInstances;

  constructor(program: Program, instances: BlockInstances) {
    super(program);
    this.instances = instances;
  }

  // Pixi3D stores the geometry it creates for a shader under this name.
  get name() {
    return 'block-shader';
  }

  createShaderGeometry(geometry: MeshGeometry3D) {
    const { buffer } = this.instances;
    const result = super.createShaderGeometry(geometry, true);
    const addAttribute = (name: string, start: number) =>
      result.addAttribute(name, buffer, 4, false, TYPES.FLOAT, INSTANCE_SIZE * 4, start * 4, true);
    for (let column = 0; column < 4; column++) {
      addAttribute(`a_ModelMatrix${column}`, column * 4);
      // Blocks never turn or stretch, so the same matrix serves their normals.
      addAttribute(`a_NormalMatrix${column}`, column * 4);
    }
    addAttribute('a_BaseColorFactor', 16);
    return result;
  }

  render({ geometry }: Mesh3D, renderer: Renderer, state: State, drawMode = DRAW_MODES.TRIANGLES) {
    const { count } = this.instances;
    if (count === 0) return;
    if (!geometry.hasShaderGeometry(this, true)) geometry.addShaderGeometry(this, true);
    renderer.shader.bind(this);
    renderer.state.set(state);
    renderer.geometry.bind(geometry.getShaderGeometry(this), this);
    renderer.geometry.draw(drawMode, undefined, undefined, count);
  }
}

/**
 * Lights a mesh like a standard material and draws it once per instance. Pixi3D can instance a mesh
 * by itself, but it copies the transform of every instance each frame. A world has about twenty
 * thousand blocks and they rarely change.
 */
export class BlockMaterial extends Material {
  readonly standard: StandardMaterial;
  readonly instances: BlockInstances;

  constructor(standard: StandardMaterial, instances: BlockInstances) {
    super();
    this.standard = standard;
    this.instances = instances;
    this.state = standard.state;
    this.renderSortType = standard.renderSortType;
  }

  get isInstancingSupported() {
    return true;
  }

  createShader(mesh: Mesh3D, renderer: Renderer) {
    // The standard material only reads instance attributes for a mesh that has an instance.
    if (mesh.instances.length === 0) mesh.createInstance();
    const shader = this.standard.createShader(mesh, renderer);
    return shader && new BlockShader(shader.program, this.instances);
  }

  updateUniforms(mesh: Mesh3D, shader: MeshShader) {
    this.standard.updateUniforms(mesh, shader);
  }
}

/** Draws blocks into the shadow map. */
export class BlockShadowPass implements RenderPass {
  readonly name = 'block-shadow';
  private light: ShadowCastingLight;
  private shaders = new Map<BlockInstances, BlockShader>();
  private state = Object.assign(new State(), { depthTest: true, culling: true, blend: false });

  constructor(light: ShadowCastingLight) {
    this.light = light;
  }

  // Water turns depth writes off, and the shadow map only clears its depth while they are on.
  clear() {
    this.light.renderer.state.set(this.state);
  }

  render(meshes: Mesh3D[]) {
    const { renderer, shadowTexture, lightViewProjection } = this.light;
    const target: RenderTexture | null = renderer.renderTexture.current;
    this.light.updateLightViewProjection();
    renderer.renderTexture.bind(shadowTexture);
    for (const mesh of meshes) {
      const shader = this.shaderFor((mesh.material as BlockMaterial).instances);
      shader.uniforms.u_LightViewProjection = lightViewProjection;
      shader.render(mesh, renderer, this.state);
    }
    renderer.renderTexture.bind(target ?? undefined);
  }

  private shaderFor(instances: BlockInstances) {
    let shader = this.shaders.get(instances);
    if (!shader) {
      const vertex = `#version 300 es
        in vec3 a_Position;
        in vec4 a_ModelMatrix0;
        in vec4 a_ModelMatrix3;
        uniform mat4 u_LightViewProjection;

        void main() {
          float size = a_ModelMatrix0.x;
          gl_Position = u_LightViewProjection * vec4(a_Position * size + a_ModelMatrix3.xyz, 1.0);
        }
      `;
      // Pixi3D's shadow map stores the distance from the light and its square, both reversed.
      const fragment = `#version 300 es
        precision highp float;
        out vec4 fragColor;

        void main() {
          float depth = gl_FragCoord.z;
          vec2 slope = vec2(dFdx(depth), dFdy(depth));
          fragColor = vec4(1.0 - depth, 1.0 - depth * depth - 0.25 * dot(slope, slope), 0.0, 0.0);
        }
      `;
      shader = new BlockShader(Program.from(vertex, fragment), instances);
      this.shaders.set(instances, shader);
    }
    return shader;
  }
}
