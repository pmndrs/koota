/**
 * Entities that are read one at a time, now and then, and never walked.
 *
 * Dimensions: light and cold data, uniform and steady traits, no links, headless.
 * Axes tested: traits from uniform to varied (12 kinds), which a read by entity is expected not
 * to notice.
 *
 * At the app size there are 512 units. They carry stats that never change and a few carry a
 * shield. A frame resolves 128 hits by looking up the attacker and the target, writes the health
 * of 2 units and gives or takes a shield from 1. The second group spreads the units over 12
 * kinds. A lookup by entity should not notice, so the two are expected to stay equal.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld } from 'koota';
import { kindTraits } from '../../kinds';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { Health, Shield, Stats } from './traits';

// Every count below is a share of the bench size.
const MASK = COUNT - 1;

function benchUnits(isSplit = false) {
  bench('frame', function* () {
    warmTraits();
    const world = createWorld();
    const units = Array.from({ length: COUNT }, (_, i) =>
      isSplit
        ? world.spawn(Stats({ attack: 5 + (i & 7), defense: i & 3 }), Health, ...kindTraits(i, 12))
        : world.spawn(Stats({ attack: 5 + (i & 7), defense: i & 3 }), Health)
    );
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
      damage = 0;
      for (let i = 0; i < COUNT / 4; i++) {
        const attacker = units[((((f * (COUNT / 4)) & MASK) + i) * 2731) & MASK];
        const target = units[((((f * (COUNT / 4)) & MASK) + i) * 1365 + 7) & MASK];
        let dealt = attacker.get(Stats)!.attack - target.get(Stats)!.defense;
        if (target.has(Shield)) dealt -= target.get(Shield)!.block;
        damage += dealt;
      }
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
    for (let i = 0; i < 32; i++) frame();

    yield {
      bench: frame,
      snapshot: () => {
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
      },
    };
    world.destroy();
  });
}

group(`unit lookup ${COUNT} @unit-lookup @cold @steady`, () => benchUnits());
group(`unit lookup ${COUNT}, 12 kinds @unit-lookup @kinds`, () => benchUnits(true));
