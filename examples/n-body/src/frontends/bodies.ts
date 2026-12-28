import { R, type ReadonlyColumns, type Table, type World } from 'koota';
import { Body, Orbiters } from '../bodies/traits';
import { Repulse } from '../repulsors/traits';

// Keep the center and orbiters together, followed by the red repulsors.
export function visitBodies(
  world: World,
  draw: (table: Table<ReadonlyColumns<typeof Body>>, repulsor: boolean) => void
) {
  const centers = world.query(Body, Orbiters);
  const repulsors = world.query(Body, Repulse).select(R(Body));
  for (const { table } of centers.select(R(Body)).tables()) draw(table, false);
  centers.select(R(Orbiters)).each((orbiters) => draw(orbiters, false));
  for (const { table } of repulsors.tables()) draw(table, true);
}
