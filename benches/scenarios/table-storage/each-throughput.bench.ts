import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, trait } from 'koota';
import { warmWalks } from '../../warm-walks';
import { warmArchetypes } from '../../warm-archetypes';

function integrate(p: { x: number; y: number }, v: { x: number; y: number }) {
  p.x += v.x;
  p.y += v.y;
}

function integrateRow(p: { x: number[]; y: number[] }, v: { x: number[]; y: number[] }, row: number) {
  p.x[row] += v.x[row];
  p.y[row] += v.y[row];
}

group('stable callback over 8192 dense rows @each-throughput', () => {
  for (const layout of ['sparse', 'table'] as const) {
    for (const mode of ['each', 'observe velocity', 'observe position', 'eachRow']) {
      bench(`${layout} / ${mode}`, function* () {
        warmWalks();
        const world = createWorld();
        const Position = trait({ x: 0, y: 0 }).setStorage(layout);
        const Velocity = trait({ x: 1, y: 2 }).setStorage(layout);
        const moving = world.query(Position, Velocity);
        for (let i = 0; i < 8192; i++) world.spawn(Position({ x: i }), Velocity);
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
            else moving.eachRow(integrateRow);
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
