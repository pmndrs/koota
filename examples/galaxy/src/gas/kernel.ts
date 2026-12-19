// Gas is smoothed particle hydrodynamics. Each particle spreads its mass over a sphere with the
// Wendland C2 kernel, which keeps particles from clumping in pairs, Dehnen & Aly 2012. The sphere's
// radius adapts so it holds about this many neighbors. https://arxiv.org/abs/1204.2471
export const NEIGHBORS = 64;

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

/**
 * Enclosed mass fraction divided by r³ for a spherical gas particle. Integrating
 * 4πr² W(r,h) gives a finite central force gradient and the point force outside h.
 * Price & Monaghan (2007), §2. https://arxiv.org/abs/astro-ph/0610872
 */
export function kernelGravity(r: number, h: number) {
  if (r >= h) return 1 / (r * r * r);
  const q = r / h;
  return (14 + q * q * (-84 + q * (140 + q * (-90 + 21 * q)))) / (h * h * h);
}
