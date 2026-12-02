import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, trait, type QueryPage, type TraitStorage } from 'koota';
import { warmWalks } from '../../warm-walks';
import { warmArchetypes } from '../../warm-archetypes';

type Vector = { x: number; y: number };
type Columns = { x: number[]; y: number[] };

function integrate(p: Vector, v: Vector) {
  p.x += v.x;
  p.y += v.y;
}

function increment(p: Vector) {
  p.y++;
}

/** Compare a single named row callback with the native counted and indexed loops. */
function walkRows(page: QueryPage, visit: (pi: number, vi: number) => void) {
  if (page.start !== undefined) {
    const end = page.start + page.count;
    for (let row = page.start; row < end; row++) visit(row, row);
  } else {
    const [pi, vi] = page.indices;
    if (pi === vi) {
      for (let i = 0; i < pi.length; i++) visit(pi[i], pi[i]);
    } else {
      for (let i = 0; i < pi.length; i++) visit(pi[i], vi[i]);
    }
  }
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

type MotionWalk = 'each' | 'getPages' | 'indexed pages' | 'row callback';

function movement(
  mode: Parameters<typeof setup>[0],
  passes?: number,
  walks: readonly MotionWalk[] = ['each', 'getPages', 'indexed pages', 'row callback']
) {
  const steps = passes ?? 4;
  for (const walk of walks) {
    let label: string = walk;
    if (passes === 0) label = 'edits only';
    else if (passes !== undefined) label = `${walk} / ${passes}x`;
    bench(`${mode} / ${label}`, function* () {
      warmArchetypes();
      const { world, Position, Velocity, Selected, moving, selected, movers } = setup(mode);
      let position: Columns, velocity: Columns;
      function integrateRows(pi: number, vi: number) {
        position.x[pi] += velocity.x[vi];
        position.y[pi] += velocity.y[vi];
      }
      let frames = 0;
      yield {
        bench: () => {
          const start = (frames++ * 32) & 8191;
          for (let i = start; i < start + 32; i++) movers[i].add(Selected);
          for (let i = start; i < start + 8; i++) movers[i].remove(Velocity);
          for (let step = 0; step < steps; step++) {
            if (walk === 'each') {
              moving.each(integrate);
            } else {
              for (const page of moving.getPages()) {
                const [p, v] = page.stores;
                if (walk === 'row callback') {
                  position = p;
                  velocity = v;
                  walkRows(page, integrateRows);
                  continue;
                }
                const [pi, vi] = page.indices;
                if (walk === 'getPages' && page.start !== undefined) {
                  const end = page.start + page.count;
                  for (let row = page.start; row < end; row++) {
                    p.x[row] += v.x[row];
                    p.y[row] += v.y[row];
                  }
                } else if (walk === 'getPages' && pi === vi) {
                  for (let i = 0; i < pi.length; i++) {
                    const row = pi[i];
                    p.x[row] += v.x[row];
                    p.y[row] += v.y[row];
                  }
                } else {
                  for (let i = 0; i < pi.length; i++) {
                    const pRow = pi[i],
                      vRow = vi[i];
                    p.x[pRow] += v.x[vRow];
                    p.y[pRow] += v.y[vRow];
                  }
                }
              }
            }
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
  movement('split');
});

// The same edits with fewer walks let Labs measure the additional cost of the walks.
group('motion frame by pass count @motion-passes', () => {
  for (const mode of ['hybrid', 'table'] as const) {
    movement(mode, 0, ['each']);
    for (const passes of [1, 4]) movement(mode, passes, ['each', 'getPages']);
  }
});

group('selection churn and point writes @table-storage @table-selection', () => {
  for (const mode of ['sparse', 'table', 'hybrid'] as const) {
    for (const walk of ['each', 'getPages']) {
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
            if (walk === 'each') {
              selected.each(increment);
            } else {
              for (const page of selected.getPages()) {
                const [p] = page.stores;
                if (page.start !== undefined) {
                  const end = page.start + page.count;
                  for (let row = page.start; row < end; row++) p.y[row]++;
                } else {
                  const [rows] = page.indices;
                  for (let i = 0; i < rows.length; i++) p.y[rows[i]]++;
                }
              }
            }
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
