// The metal mass fraction of the Sun in the abundances the table below was computed for, Anders &
// Grevesse 1989. https://doi.org/10.1016/0016-7037(89)90286-X
const TABLE_METALS = 0.0194;

// How much faster gas of solar metallicity radiates than metal free gas, in erg cm³/s per hydrogen
// atom pair, every twentieth of a decade from 10^4 to 10^8.5 K. Each value is the difference
// between the solar and the metal free curves of Sutherland & Dopita 1993, in collisional
// ionization equilibrium. Carbon and oxygen lines peak near 10^5 K and iron near 10^6 K
// https://doi.org/10.1086/191823
const excess = [
  -25.88, -24.48, -23.64, -22.98, -22.58, -22.4, -22.32, -22.22, -22.06, -21.91, -21.75, -21.61,
  -21.48, -21.36, -21.26, -21.16, -21.07, -20.99, -20.94, -20.89, -20.89, -20.92, -20.92, -20.9,
  -20.87, -20.86, -20.84, -20.84, -20.87, -21.01, -21.24, -21.44, -21.55, -21.59, -21.6, -21.6,
  -21.65, -21.75, -21.83, -21.85, -21.86, -21.86, -21.85, -21.84, -21.84, -21.87, -21.97, -22.11,
  -22.23, -22.32, -22.38, -22.42, -22.45, -22.5, -22.53, -22.56, -22.6, -22.6, -22.58, -22.57, -22.58,
  -22.6, -22.65, -22.71, -22.77, -22.82, -22.87, -22.91, -22.93, -22.97, -22.97, -23, -23.01, -22.99,
  -22.99, -22.97, -23, -22.98, -22.96, -22.97, -22.97, -22.95, -22.93, -22.91, -22.91, -22.89, -22.87,
  -22.88, -22.86, -22.84, -22.85,
].map((log) => 10 ** log);

/**
 * The extra cooling rate metals add, in erg cm³/s per hydrogen atom pair, for gas with a metal mass
 * fraction at a temperature in kelvin. Metal lines scale with the number of metal atoms, so the
 * excess scales with metallicity. Below 10^4 K the gas is neutral and has no electrons to excite
 * them. The table assumes collisional equilibrium, which overstates metal cooling in thin gas the
 * ultraviolet background ionizes further, Wiersma et al. 2009.
 * https://doi.org/10.1111/j.1365-2966.2008.14191.x
 */
export function metalCooling(temperature: number, metals: number) {
  const at = (Math.log10(temperature) - 4) / 0.05;
  if (at < 0) return 0;
  const i = Math.min(Math.floor(at), excess.length - 2);
  const t = Math.min(at - i, 1);
  return (excess[i] + (excess[i + 1] - excess[i]) * t) * (metals / TABLE_METALS);
}
