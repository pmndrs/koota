import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, table, trait } from 'koota';
import { warmWalks } from '../../warm-walks';

function setup(mode: 'sparse' | 'table' | 'hybrid' | 'split') {
  warmWalks();
  const world = createWorld();
  const Position = trait({ x: 0, y: 0 });
  const Velocity = trait({ x: 1, y: 2 });
  const Selected = trait();
  if (mode !== 'sparse') table(Position);
  if (mode === 'hybrid' || mode === 'table') table(Velocity);
  if (mode === 'table') table(Selected);
  const moving = world.query(Position, Velocity);
  const selected = world.query(Position, Selected);
  const entities = Array.from({ length: 65536 }, (_, i) => world.spawn(Position({ x: i })));
  // An odd stride permutes all 16-bit indices. Activation order differs from entity id order.
  const movers = Array.from({ length: 8192 }, (_, i) => entities[(i * 40503) & 65535]);
  for (const entity of movers) entity.add(Velocity);
  return { world, Position, Velocity, Selected, moving, selected, entities, movers };
}

function movement(mode: Parameters<typeof setup>[0]) {
  for (const walk of mode === 'split'
    ? ['each', 'getPages', 'per-store pages']
    : ['each', 'getPages']) {
    bench(`${mode} / ${walk}`, function* () {
      const { world, Position, Velocity, Selected, moving, selected, movers } = setup(mode);
      let frames = 0;
      yield {
        bench: () => {
          const start = (frames++ * 32) & 8191;
          for (let i = start; i < start + 32; i++) movers[i].add(Selected);
          for (let i = start; i < start + 8; i++) movers[i].remove(Velocity);
          for (let step = 0; step < 4; step++) {
            if (walk === 'each') {
              moving.each((p, v) => {
                p.x += v.x;
                p.y += v.y;
              });
            } else if (walk === 'per-store pages') {
              for (const {
                stores: [p, v],
                indices: [pi, vi],
              } of moving.getPages({ indices: 'per-store' })) {
                for (let i = 0; i < pi.length; i++) {
                  p.x[pi[i]] += v.x[vi[i]];
                  p.y[pi[i]] += v.y[vi[i]];
                }
              }
            } else {
              for (const {
                stores: [p, v],
                indices,
              } of moving.getPages()) {
                for (let i = 0; i < indices.length; i++) {
                  const row = indices[i];
                  p.x[row] += v.x[row];
                  p.y[row] += v.y[row];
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
          assert.equal(total, frames * 8184 * 8);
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

group('selection churn and point writes @table-storage @table-selection', () => {
  for (const mode of ['sparse', 'table', 'hybrid'] as const) {
    bench(mode, function* () {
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
          selected.each((p) => {
            p.y += 1;
          });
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
});
