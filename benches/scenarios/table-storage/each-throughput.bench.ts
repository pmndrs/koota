import { assert, bench, group } from '@pmndrs/labs';
import { $internal, createWorld, trait, type QueryPage, type Trait } from 'koota';
import { warmWalks } from '../../warm-walks';
import { warmArchetypes } from '../../warm-archetypes';

function integrate(p: { x: number; y: number }, v: { x: number; y: number }) {
  p.x += v.x;
  p.y += v.y;
}

/** The production record accessors walking the same known ranges as the raw loop. */
function denseCursors(position: Trait, velocity: Trait) {
  const pc = position[$internal].cursor!;
  const vc = velocity[$internal].cursor!;
  const p = pc.compile('p', 'ps', 'physicalPage', 'row');
  const v = vc.compile('v', 'vs', 'physicalPage', 'row');
  // The page already holds each field's native array.
  const bind = (p.bind + v.bind).replaceAll('[physicalPage]', '');
  return new Function(
    'p',
    'v',
    'integrate',
    `return function walk(pages) {
    ${p.init} ${v.init}
    for (const page of pages) {
      const [ps, vs] = page.stores;
      ${bind}
      // The integer bound keeps the row a small integer through the inlined callback.
      const start = page.indices[0][0], end = (start + page.count) | 0;
      for (let row = start; row < end; row++) {
        ${p.seek.plain} ${v.seek.plain} integrate(p, v); ${p.flush.plain} ${v.flush.plain}
      }
    }
  }`
  )(pc.create().plain, vc.create().plain, integrate) as (pages: readonly QueryPage[]) => void;
}

group('stable callback over 8192 dense rows @each-throughput', () => {
  for (const layout of ['sparse', 'table'] as const) {
    for (const mode of [
      'each',
      'observe velocity',
      'observe position',
      'dense cursors',
      'counted pages',
      'indexed pages',
    ]) {
      bench(`${layout} / ${mode}`, function* () {
        warmWalks();
        const world = createWorld();
        const Position = trait({ x: 0, y: 0 }).setStorage(layout);
        const Velocity = trait({ x: 1, y: 2 }).setStorage(layout);
        const moving = world.query(Position, Velocity);
        for (let i = 0; i < 8192; i++) world.spawn(Position({ x: i }), Velocity);
        for (const page of moving.getPages()) {
          for (const rows of page.indices) {
            for (let i = 0; i < rows.length; i++) assert.equal(rows[i], rows[0] + i);
          }
        }
        const cursors = denseCursors(Position, Velocity);
        let walks = 0,
          changes = 0;
        function onChange() {
          changes++;
        }
        if (mode === 'observe position') world.onChange(Position, onChange);
        if (mode === 'observe velocity') world.onChange(Velocity, onChange);
        yield {
          bench: () => {
            if (mode === 'each' || mode.startsWith('observe')) moving.each(integrate);
            else if (mode === 'dense cursors') cursors(moving.getPages());
            else
              for (const page of moving.getPages()) {
                const [p, v] = page.stores;
                const [pi, vi] = page.indices;
                if (mode === 'counted pages') {
                  const end = pi[0] + page.count;
                  for (let row = pi[0]; row < end; row++) {
                    p.x[row] += v.x[row];
                    p.y[row] += v.y[row];
                  }
                } else
                  for (let i = 0; i < pi.length; i++) {
                    p.x[pi[i]] += v.x[vi[i]];
                    p.y[pi[i]] += v.y[vi[i]];
                  }
              }
            walks++;
          },
          snapshot: () => {
            for (let i = 0; i < moving.length; i++) {
              assert.equal(moving.toArray()[i]!.get(Position), { x: i + walks, y: walks * 2 });
            }
            assert.equal(changes, mode === 'observe position' ? walks * moving.length : 0);
            return moving.length;
          },
        };
        world.destroy();
      });
    }
  }
});

group('packed motion with edits on an unrelated entity @unrelated-motion', () => {
  for (const storage of ['sparse', 'table'] as const) {
    for (const walk of [false, true]) {
      bench(`${storage} edit / ${walk ? 'with motion' : 'edits only'}`, function* () {
        warmWalks();
        warmArchetypes();
        const world = createWorld();
        const Position = trait({ x: 0, y: 0 }).setStorage('table');
        const Velocity = trait({ x: 1, y: 2 }).setStorage('table');
        const Other = trait().setStorage('table');
        const Flag = trait().setStorage(storage);
        const moving = world.query(Position, Velocity);
        const movers = Array.from({ length: 8192 }, (_, x) => world.spawn(Position({ x }), Velocity));
        const other = world.spawn(Other);
        moving.each(integrate);
        let passes = 1;
        yield {
          bench() {
            other.add(Flag);
            other.remove(Flag);
            if (walk) {
              moving.each(integrate);
              passes++;
            }
          },
          snapshot() {
            assert.equal(other.has(Flag), false);
            assert.equal(moving.length, movers.length);
            for (let i = 0; i < movers.length; i++) {
              assert.equal(movers[i].get(Position), { x: i + passes, y: 2 * passes });
            }
            return movers.length;
          },
        };
        world.destroy();
      });
    }
  }
});
