/**
 * Reading a unit by entity should cost about the same whether the units occupy one
 * kind of row or 12.
 *
 * Dimensions: light and cold data, uniform and steady traits, no links, headless.
 * Axes tested: traits from uniform to varied (12 kinds), which a read by entity is expected not
 * to notice.
 *
 * At the app size there are 512 units. They carry stats that never change and a few carry a
 * shield. A frame resolves 128 hits by looking up the attacker and the target, writes the health
 * of 2 units and gives or takes a shield from 1. Two permanent traits form one kind or 12
 * kinds. A lookup by entity should cost the same in both groups.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, system } from 'koota';
import { kindTraits } from '../../kinds';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { Health, Shield, Stats } from './traits';

// Every count below is a share of the bench size.
const MASK = COUNT - 1;

type State = ReturnType<typeof createUnits>;

const resolveHits = system((_, state: State) => {
  const { units, health, shielded } = state;
  // The frame number wraps so every index stays a small integer.
  const f = state.frames;
  state.frames = (f + 1) & MASK;
  let damage = 0;
  for (let i = 0; i < COUNT / 4; i++) {
    const attacker = units[((((f * (COUNT / 4)) & MASK) + i) * 2731) & MASK];
    const target = units[((((f * (COUNT / 4)) & MASK) + i) * 1365 + 7) & MASK];
    let dealt = attacker.get(Stats)!.attack - target.get(Stats)!.defense;
    if (target.has(Shield)) dealt -= target.get(Shield)!.block;
    damage += dealt;
  }
  state.damage = damage;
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
});

function createUnits(kinds: 1 | 12) {
  const world = createWorld();
  const units = Array.from({ length: COUNT }, (_, i) =>
    world.spawn(Stats({ attack: 5 + (i & 7), defense: i & 3 }), Health, ...kindTraits(i, kinds))
  );
  const shielded = new Uint8Array(COUNT);
  for (let i = 0; i < COUNT; i += 16) {
    units[i].add(Shield);
    shielded[i] = 1;
  }
  return {
    world,
    units,
    shielded,
    health: new Int32Array(COUNT).fill(100),
    frames: 0,
    damage: 0,
  };
}

function check({ units, health, shielded, damage, frames }: State) {
  for (let i = 0; i < COUNT; i++) {
    assert.equal(units[i].get(Health)!.value, health[i]);
    assert.equal(units[i].has(Shield), shielded[i] === 1);
  }
  // The last frame's hits, worked out from what the units were given. Its shield changes came
  // after the hits, so they are undone first.
  const f = (frames - 1) & MASK;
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
}

function benchUnits(kinds: 1 | 12) {
  bench('frame', function* () {
    warmTraits();
    const state = createUnits(kinds);
    const { world } = state;
    for (let i = 0; i < 32; i++) resolveHits(world, state);
    yield { bench: () => resolveHits(world, state), snapshot: () => check(state) };
    world.destroy();
  });
}

group(`unit lookup ${COUNT}, one kind @unit-lookup @cold @steady @kinds`, () => benchUnits(1));
group(`unit lookup ${COUNT}, 12 kinds @unit-lookup @cold @steady @kinds`, () => benchUnits(12));
