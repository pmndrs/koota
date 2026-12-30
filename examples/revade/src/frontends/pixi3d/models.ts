import { DRAW_MODES } from 'pixi.js';
import { Color, Container3D, Mesh3D, MeshGeometry3D, StandardMaterial } from 'pixi3d/pixi7';

function createMaterial(color: string) {
  const material = new StandardMaterial();
  material.unlit = true;
  material.baseColor = Color.fromHex(color);
  return material;
}

/** Creates a mesh that draws the edges of every triangle in a geometry. */
export function createWireframe({ positions, indices }: MeshGeometry3D, color: string) {
  const triangles = indices!.buffer;
  const edges = new Uint16Array(triangles.length * 2);
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = triangles.subarray(i, i + 3);
    edges.set([a, b, b, c, c, a], i * 2);
  }
  const geometry = Object.assign(new MeshGeometry3D(), { positions, indices: { buffer: edges } });
  const material = createMaterial(color);
  material.drawMode = DRAW_MODES.LINES;
  return new Mesh3D(geometry, material);
}

export function createShip() {
  const hull = createWireframe(Mesh3D.createCube().geometry, '#ffa500');
  hull.scale.set(0.5);

  // A cone that points away from the stern.
  const cone = Mesh3D.createCylinder(undefined, {
    radiusTop: 0.3,
    radiusBottom: 0,
    radialSegments: 8,
  });
  const flame = createWireframe(cone.geometry, '#ff4400');

  const sphere = Mesh3D.createSphere(undefined, { radius: 1.1, segments: 8, rings: 8 });
  const shield = createWireframe(sphere.geometry, '#0000ff');

  const object = new Container3D();
  object.addChild(hull, flame, shield);
  return { object, flame, shield };
}

/** Creates sparks that fly apart evenly from a random angle. They fade together in one material. */
export function createExplosion(geometry: MeshGeometry3D, count: number) {
  const object = new Container3D();
  const material = createMaterial('#ffbc00');
  const start = Math.random() * Math.PI * 2;
  const sparks = Array.from({ length: count }, (_, i) => {
    const angle = start + (i / count) * Math.PI * 2;
    const mesh = object.addChild(new Mesh3D(geometry, material));
    return { mesh, x: Math.cos(angle), y: Math.sin(angle) };
  });
  return { object, material, sparks };
}
