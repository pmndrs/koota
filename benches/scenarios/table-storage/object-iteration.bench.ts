import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, trait } from 'koota';
import { warmWalks } from '../../warm-walks';

function applyForce(body: { mass: number }, force: { value: number }) {
  body.mass += force.value;
}

group('object and column iteration @table-storage @table-objects', () => {
  for (const layout of ['sparse', 'table', 'split'] as const) {
    bench(`${layout} / each`, function* () {
      warmWalks();
      const world = createWorld();
      const Body = trait(() => ({ mass: 0 })).setStorage(layout === 'sparse' ? 'sparse' : 'table');
      const Force = trait({ value: 1 }).setStorage(layout === 'table' ? 'table' : 'sparse');
      const query = world.query(Body, Force);
      for (let i = 0; i < 8192; i++) world.spawn(Body({ mass: i }), Force);
      let walks = 0;
      yield {
        bench: () => {
          query.each(applyForce);
          walks++;
        },
        snapshot: () => {
          for (let i = 0; i < query.length; i++)
            assert.equal(query.toArray()[i]!.get(Body)!.mass, i + walks);
          return query.length;
        },
      };
      world.destroy();
    });
  }
});
