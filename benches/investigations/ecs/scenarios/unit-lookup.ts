/**
 * The frame of scenarios/unit-lookup as the comparison runs it. Stats are read through a view and
 * the units are of one kind without the two traits that tell kinds apart.
 */
import { assert } from '@pmndrs/labs';
import { createWorld, R } from 'koota';
import { Health, Shield, Stats } from '../../../scenarios/unit-lookup/traits';
import { COUNT } from '../../../size';

// Every count below is a share of the bench size.
const MASK = COUNT - 1;

export function createScenario(storage?: 'table' | 'sparse') {
  if (storage) Shield.setStorage(storage);
  const world = createWorld();
  const units = Array.from({ length: COUNT }, (_, i) =>
    world.spawn(Stats({ attack: 5 + (i & 7), defense: i & 3 }), Health)
  );
  const stats = world.query(R(Stats));
  const shielded = new Uint8Array(COUNT);
  const health = new Int32Array(COUNT).fill(100);
  for (let i = 0; i < COUNT; i += 16) {
    units[i].add(Shield);
    shielded[i] = 1;
  }
  let frames = 0;
  let last = 0;
  let damage = 0;
  // The frame number wraps so every index stays a small integer.
  const frame = () => {
    const f = frames;
    frames = (frames + 1) & MASK;
    last = f;
    let total = 0;
    const hits = COUNT / 4;
    const first = (f * hits) & MASK;
    for (let i = first; i < first + hits; i++) {
      const attacker = units[(i * 2731) & MASK];
      const target = units[(i * 1365 + 7) & MASK];
      // The view moves one cursor from unit to unit, so read a field before the next lookup.
      total += stats.get(attacker).attack - stats.get(target).defense;
      total -= target.get(Shield)?.block ?? 0;
    }
    damage = total;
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
  const check = () => {
    for (let i = 0; i < COUNT; i++) {
      assert.equal(units[i].get(Health)!.value, health[i]);
      assert.equal(units[i].has(Shield), shielded[i] === 1);
    }
    // The last frame's hits, worked out from what the units were given. Its shield changes
    // came after the hits, so they are undone first.
    const f = last;
    const before = shielded.slice();
    for (let i = 0; i < COUNT / 512; i++)
      before[((((f * (COUNT / 512)) & MASK) + i) * 819) & MASK] ^= 1;
    let expected = 0;
    for (let i = 0; i < COUNT / 4; i++) {
      const attacker = ((((f * (COUNT / 4)) & MASK) + i) * 2731) & MASK;
      const target = ((((f * (COUNT / 4)) & MASK) + i) * 1365 + 7) & MASK;
      expected += 5 + (attacker & 7) - (target & 3) - (before[target] === 1 ? 2 : 0);
    }
    assert.equal(damage, expected);
    return COUNT / 4;
  };
  return { frame, checksum, check, storage: () => [Shield.storage] };
}
