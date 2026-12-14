// Gas is smoothed particle hydrodynamics. Each particle spreads its mass over a sphere with the
// Wendland C2 kernel, which keeps particles from clumping in pairs, Dehnen & Aly 2012. The sphere's
// radius adapts so it holds about this many neighbors
export const NEIGHBORS = 64;

// Space per particle for its neighbor count and indices. Longer lists are searched again.
export const NEIGHBOR_STRIDE = 2 * NEIGHBORS;

const NORM = 21 / (2 * Math.PI);

/** The kernel at distance r for a sphere of radius h. */
export function kernel(r: number, h: number) {
  const q = r / h;
  if (q >= 1) return 0;
  const t = 1 - q;
  return (NORM / (h * h * h)) * t * t * t * t * (1 + 4 * q);
}

/** The kernel's slope with distance at r for a sphere of radius h. */
export function kernelSlope(r: number, h: number) {
  const q = r / h;
  if (q >= 1) return 0;
  const t = 1 - q;
  return (NORM / (h * h * h * h)) * -20 * q * t * t * t;
}
