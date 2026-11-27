import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, table, trait } from 'koota';
import { warmWalks } from '../../warm-walks';

function applyForce(body: { mass: number }, force: { value: number }) {
  body.mass += force.value;
}

group('object and column iteration @table-storage @table-objects', () => {
  for (const layout of ['sparse', 'table', 'split'] as const) {
    bench(`${layout} / each`, function* () {
      warmWalks();
      const world = createWorld();
      const Body = trait(() => ({ mass: 0 }));
      const Force = trait({ value: 1 });
      if (layout !== 'sparse') table(Body);
      if (layout === 'table') table(Force);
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
            assert.equal(query.at(i)!.get(Body)!.mass, i + walks);
          return query.length;
        },
      };
      world.destroy();
    });
  }
});
