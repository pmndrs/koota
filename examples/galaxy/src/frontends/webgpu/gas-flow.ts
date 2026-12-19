import { R, type World } from 'koota';
import { Mass, Position, Velocity } from '../../bodies/traits';
import { temperatureOf } from '../../cooling/rates';
import { Gas } from '../../gas/traits';

// The inner 24 kpc, with one sample per kpc. The camera moves through this fixed grid.
export const FLOW_SIZE = 24;
export const FLOW_LENGTH = 8 * FLOW_SIZE ** 3;
// Direct irradiance in W/m² that gives half the display response.
export const halfLightFlux = 3e-6;

/** Two grids share a transfer buffer. The first holds motion and density,
 * the second holds the light incident on the same cool gas.
 */
export function gasFlow(world: World, field = new Float32Array(FLOW_LENGTH)) {
  const size = FLOW_SIZE;
  const light = field.subarray(FLOW_LENGTH / 2);
  field.fill(0);
  world
    .query(R(Position, Velocity, Mass, Gas))
    .each((position, { x: vx, y: vy, z: vz }, mass, gas) => {
      const x = position.x + (size - 1) / 2;
      const y = position.y + (size - 1) / 2;
      const z = position.z + (size - 1) / 2;
      if (x <= -2 || x >= size + 1 || y <= -2 || y >= size + 1 || z <= -2 || z >= size + 1) return;

      // Hot gas still glows in the base layer. Fade in cloud structure as it cools.
      const temperature = temperatureOf(gas.density, gas.energy);
      const cool = Math.min(1, Math.max(0, (3e5 - temperature) / 2e5));
      if (!cool) return;

      // Spread each particle over two cells in every direction. The normalized
      // kernel (1 - r²/4)³ goes smoothly to zero as the particle crosses a cell.
      const scale = (315 / (512 * Math.PI)) * ((mass.value * cool) / 1e6);
      const { $0: fx, $1: fy, $2: fz, $3: flux } = gas.incident;
      for (let k = Math.max(0, Math.floor(z) - 1); k < size && k < z + 2; k++) {
        const dz = (k - z) ** 2;
        for (let j = Math.max(0, Math.floor(y) - 1); j < size && j < y + 2; j++) {
          const yz = (j - y) ** 2 + dz;
          if (yz >= 4) continue;
          for (let i = Math.max(0, Math.floor(x) - 1); i < size && i < x + 2; i++) {
            const u = 1 - 0.25 * ((i - x) ** 2 + yz);
            if (u <= 0) continue;
            const weight = scale * u * u * u;
            const at = 4 * ((k * size + j) * size + i);
            field[at] += vx * weight;
            field[at + 1] += vy * weight;
            field[at + 2] += vz * weight;
            field[at + 3] += weight;
            light[at] += fx * weight;
            light[at + 1] += fy * weight;
            light[at + 2] += fz * weight;
            light[at + 3] += flux * weight;
          }
        }
      }
    });

  // Velocity in kpc/Myr and log density in millions of solar masses per kpc³.
  for (let i = 0; i < light.length; i += 4) {
    const density = field[i + 3];
    if (!density) continue;
    field[i] /= density;
    field[i + 1] /= density;
    field[i + 2] /= density;
    field[i + 3] = Math.log2(1 + density);
    // Apply the same response as incidentLight to the mass-weighted mean.
    const response = 1 / (light[i + 3] + density * halfLightFlux);
    for (let j = i; j < i + 4; j++) light[j] *= response;
  }
  return field;
}
