import { createWorld, system, type Entity } from 'koota';
import { Health, Shield, Stats } from '../../../scenarios/unit-lookup/traits';
import { COUNT } from '../../../size';

const MASK = COUNT - 1;

/**
 * The hits of scenarios/unit-lookup in a system that reads each unit with get, as an app would.
 * The Vite plugin turns each read into one of a single column. The other frame reads the stats
 * through a view, which is the fastest way without the plugin.
 */
const resolveHits = system((_world, units: Entity[], first: number, hits: number) => {
  let total = 0;
  for (let i = first; i < first + hits; i++) {
    const attacker = units[(i * 2731) & MASK];
    const target = units[(i * 1365 + 7) & MASK];
    total += attacker.get(Stats)!.attack - target.get(Stats)!.defense;
    total -= target.get(Shield)?.block ?? 0;
  }
  return total;
});

export function createScenario() {
  const world = createWorld();
  const units = Array.from({ length: COUNT }, (_, i) =>
    world.spawn(Stats({ attack: 5 + (i & 7), defense: i & 3 }), Health)
  );
  const shielded = new Uint8Array(COUNT);
  const health = new Int32Array(COUNT).fill(100);
  for (let i = 0; i < COUNT; i += 16) {
    units[i].add(Shield);
    shielded[i] = 1;
  }
  let frames = 0;
  let damage = 0;
  const frame = () => {
    const f = frames;
    frames = (frames + 1) & MASK;
    const hits = COUNT / 4;
    damage = resolveHits(world, units, (f * hits) & MASK, hits);
    for (let i = 0; i < COUNT / 256; i++) {
      const index = ((((f * (COUNT / 256)) & MASK) + i) * 3277) & MASK;
      units[index].set(Health, { value: --health[index] });
    }
    for (let i = 0; i < COUNT / 512; i++) {
      const index = ((((f * (COUNT / 512)) & MASK) + i) * 819) & MASK;
      if (shielded[index] === 1) units[index].remove(Shield);
      else units[index].add(Shield);
      shielded[index] ^= 1;
    }
  };

  const checksum = () => {
    let hp = 0,
      shields = 0,
      block = 0;
    for (const [i, unit] of units.entries()) {
      hp += (i + 1) * unit.get(Health)!.value;
      if (unit.has(Shield)) {
        shields += i + 1;
        block += unit.get(Shield)!.block;
      }
    }
    return [damage, hp, shields, block];
  };

  return { frame, checksum, check: () => {}, storage: () => [Shield.storage] };
}
