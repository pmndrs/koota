import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, trait, type TraitStorage } from 'koota';
import { warmWalks } from '../../warm-walks';
import { warmArchetypes } from '../../warm-archetypes';

type Vector = { x: number; y: number };
type Columns = { x: number[]; y: number[] };

function integrate(p: Vector, v: Vector) {
  p.x += v.x;
  p.y += v.y;
}

function integrateRow(p: Columns, v: Columns, row: number) {
  p.x[row] += v.x[row];
  p.y[row] += v.y[row];
}

function increment(p: Vector) {
  p.y++;
}

function incrementRow(p: Columns, row: number) {
  p.y[row]++;
}

function setup(mode: 'sparse' | 'table' | 'hybrid' | 'split') {
  warmWalks();
  const world = createWorld();
  const packed = (table: boolean): TraitStorage => (table ? 'table' : 'sparse');
  const Position = trait({ x: 0, y: 0 }).setStorage(packed(mode !== 'sparse'));
  const Velocity = trait({ x: 1, y: 2 }).setStorage(packed(mode === 'hybrid' || mode === 'table'));
  const Selected = trait().setStorage(packed(mode === 'table'));
  const moving = world.query(Position, Velocity);
  const selected = world.query(Position, Selected);
  const entities = Array.from({ length: 65536 }, (_, i) => world.spawn(Position({ x: i })));
  // An odd stride permutes all 16-bit indices. Activation order differs from entity id order.
  const movers = Array.from({ length: 8192 }, (_, i) => entities[(i * 40503) & 65535]);
  for (const entity of movers) entity.add(Velocity);
  return { world, Position, Velocity, Selected, moving, selected, entities, movers };
}

type MotionWalk = 'each' | 'eachRow';

function movement(
  mode: Parameters<typeof setup>[0],
  passes?: number,
  walks: readonly MotionWalk[] = ['each', 'eachRow']
) {
  const steps = passes ?? 4;
  for (const walk of walks) {
    let label: string = walk;
    if (passes === 0) label = 'edits only';
    else if (passes !== undefined) label = `${walk} / ${passes}x`;
    bench(`${mode} / ${label}`, function* () {
      warmArchetypes();
      const { world, Position, Velocity, Selected, moving, selected, movers } = setup(mode);
      let frames = 0;
      yield {
        bench: () => {
          const start = (frames++ * 32) & 8191;
          for (let i = start; i < start + 32; i++) movers[i].add(Selected);
          for (let i = start; i < start + 8; i++) movers[i].remove(Velocity);
          for (let step = 0; step < steps; step++) {
            if (walk === 'each') moving.each(integrate);
            else moving.eachRow(integrateRow);
          }
          for (let i = start; i < start + 8; i++) movers[i].add(Velocity);
          for (let i = start; i < start + 32; i++) movers[i].remove(Selected);
        },
        snapshot: () => {
          assert.equal(moving.length, 8192);
          assert.equal(selected.length, 0);
          let total = 0;
          for (let i = 0; i < movers.length; i++) {
            const position = movers[i].get(Position)!;
            assert.equal(position.x - position.y / 2, (i * 40503) & 65535);
            total += position.y;
          }
          assert.equal(total, frames * 8184 * steps * 2);
          return total / frames;
        },
      };
      world.destroy();
    });
  }
}

group('moving bodies with structural edits @table-storage @table-motion', () => {
  for (const mode of ['sparse', 'table', 'hybrid'] as const) movement(mode);
});

group('motion with table position and sparse velocity @table-storage @table-split', () => {
  // The two traits share no row, so only each walks them together.
  movement('split', undefined, ['each']);
});

// The same edits with fewer walks let Labs measure the additional cost of the walks.
group('motion frame by pass count @motion-passes', () => {
  for (const mode of ['hybrid', 'table'] as const) {
    movement(mode, 0, ['each']);
    for (const passes of [1, 4]) movement(mode, passes, ['each', 'eachRow']);
  }
});

group('selection churn and point writes @table-storage @table-selection', () => {
  for (const mode of ['sparse', 'table', 'hybrid'] as const) {
    for (const walk of ['each', 'eachRow']) {
      bench(`${mode} / ${walk}`, function* () {
        warmArchetypes();
        const { world, Position, Selected, selected, entities } = setup(mode);
        let frames = 0;
        yield {
          bench: () => {
            const start = frames++ * 256;
            for (let i = start; i < start + 256; i++) {
              const entity = entities[(i * 25173) & 65535];
              entity.add(Selected);
              entity.set(Position, { y: 1 });
            }
            if (walk === 'each') selected.each(increment);
            else selected.eachRow(incrementRow);
            for (let i = start; i < start + 256; i++) entities[(i * 25173) & 65535].remove(Selected);
          },
          snapshot: () => {
            assert.equal(selected.length, 0);
            for (let i = (frames - 1) * 256; i < frames * 256; i++) {
              const id = (i * 25173) & 65535;
              assert.equal(entities[id].get(Position), { x: id, y: 2 });
            }
            return 256;
          },
        };
        world.destroy();
      });
    }
  }
});

// A spawn places its row once and a destroy removes it once, however many table traits there are.
group('spawn and destroy 1k with five traits @table-storage @table-lifecycle', () => {
  for (const storage of ['sparse', 'table'] as const) {
    bench(`${storage} / spawn + destroy`, function* () {
      warmArchetypes();
      const world = createWorld();
      const Position = trait({ x: 0, y: 0 }).setStorage(storage);
      const Velocity = trait({ x: 1, y: 2 }).setStorage(storage);
      const Mass = trait({ value: 1 }).setStorage(storage);
      const Solid = trait().setStorage(storage);
      const Awake = trait().setStorage(storage);
      const moving = world.query(Position, Velocity);
      // Rows that stay give each destroy a row to move into its place.
      for (let i = 0; i < 2000; i++) world.spawn(Position, Velocity, Mass, Solid, Awake);
      const batch = new Array<ReturnType<typeof world.spawn>>(1000);
      let total = 0;
      yield {
        bench: () => {
          for (let i = 0; i < 1000; i++) {
            batch[i] = world.spawn(Position({ x: i, y: 0 }), Velocity, Mass, Solid, Awake);
          }
          total += moving.length;
          for (let i = 0; i < 1000; i++) batch[i].destroy();
        },
        snapshot: () => {
          assert.equal(moving.length, 2000);
          return total;
        },
      };
      world.destroy();
    });
  }
});
