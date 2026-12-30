import type { Texture } from 'pixi.js';
import {
  Container3D,
  MaterialRenderSortType,
  Mesh3D,
  MeshGeometry3D,
  type ShadowCastingLight,
  StandardMaterial,
  StandardMaterialAlphaMode,
  StandardMaterialTexture,
} from 'pixi3d/pixi7';
import { Vector3 } from 'three';
import { BLOCK_KINDS, type BlockKindName, isSolidBlock } from '../../../blocks/kinds';
import type { BlockTextures } from '../assets';
import { BlockInstances } from './instances';
import { BlockMaterial } from './material';

const TOP = new Vector3(0, 1, 0);
const BOTTOM = new Vector3(0, -1, 0);
const SIDES = [
  new Vector3(1, 0, 0),
  new Vector3(-1, 0, 0),
  new Vector3(0, 0, 1),
  new Vector3(0, 0, -1),
];

/** Creates some faces of a unit cube, each showing the whole texture. */
export function createFaces(normals: Vector3[]) {
  const positions: number[] = [];
  const indices: number[] = [];
  normals.forEach((normal, face) => {
    // The top of the texture points up on the sides, and north or south on the other two faces.
    const up = normal.y === 0 ? TOP : new Vector3(0, 0, -normal.y);
    const right = up.clone().cross(normal);
    for (const [x, y] of [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
    ]) {
      const corner = normal.clone().multiplyScalar(0.5);
      positions.push(...corner.addScaledVector(right, x).addScaledVector(up, y));
    }
    indices.push(...[0, 1, 2, 0, 2, 3].map((corner) => face * 4 + corner));
  });
  return Object.assign(new MeshGeometry3D(), {
    positions: { buffer: new Float32Array(positions) },
    normals: {
      buffer: new Float32Array(normals.flatMap(({ x, y, z }) => Array(4).fill([x, y, z]).flat())),
    },
    uvs: [{ buffer: new Float32Array(normals.flatMap(() => [0, 1, 1, 1, 1, 0, 0, 0])) }],
    indices: { buffer: new Uint16Array(indices) },
  });
}

export function createMaterial(texture: Texture) {
  const material = new StandardMaterial();
  material.metallic = 0;
  material.baseColorTexture = new StandardMaterialTexture(texture.baseTexture);
  return material;
}

function createKind(kind: BlockKindName, textures: BlockTextures, shadow: ShadowCastingLight) {
  const instances = new BlockInstances(kind === 'water' ? 0.7 : 1);

  function createMesh(texture: Texture, normals: Vector3[]) {
    const material = createMaterial(texture);
    material.shadowCastingLight = shadow;
    if (kind === 'leaves') {
      material.alphaMode = StandardMaterialAlphaMode.mask;
      material.doubleSided = true;
    }
    if (kind === 'water') {
      material.renderSortType = MaterialRenderSortType.transparent;
      material.depthMask = false;
    }
    const mesh = new Mesh3D(createFaces(normals), new BlockMaterial(material, instances));
    if (isSolidBlock(kind)) mesh.enableRenderPass('block-shadow');
    return mesh;
  }

  switch (kind) {
    case 'grass':
      return {
        instances,
        meshes: [
          createMesh(textures.grassSide, SIDES),
          createMesh(textures.grassTop, [TOP]),
          createMesh(textures.dirt, [BOTTOM]),
        ],
      };
    case 'log':
      return {
        instances,
        meshes: [createMesh(textures.logSide, SIDES), createMesh(textures.logTop, [TOP, BOTTOM])],
      };
    default:
      return { instances, meshes: [createMesh(textures[kind], [...SIDES, TOP, BOTTOM])] };
  }
}

/** Creates the meshes of every kind of block, and the instances they draw. */
export function createBlocks(textures: BlockTextures, shadow: ShadowCastingLight) {
  const object = new Container3D();
  const instances = {} as Record<BlockKindName, BlockInstances>;
  for (const kind of BLOCK_KINDS) {
    const { instances: rows, meshes } = createKind(kind, textures, shadow);
    instances[kind] = rows;
    object.addChild(...meshes);
  }
  return { object, instances };
}
