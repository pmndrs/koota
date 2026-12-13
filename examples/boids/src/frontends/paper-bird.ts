export const wingRootY = 0.32;

export function createBirdShape() {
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
  return { vertices: new Float32Array(vertices.flat()), indices: new Uint16Array(faces.flat()) };
}
