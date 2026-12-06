import { bench, group } from '@pmndrs/labs';
import { createQuery, createWorld, trait, type Entity } from 'koota';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';

const Position = trait({ x: 0, y: 0 });
const Link = trait({ to: 0 });

/** Each entity reads the position of another it links to, as a child reads its parent's. */
group(`read linked entity ${COUNT} @query @query-walk @cursor`, () => {
  const setup = () => {
    const world = createWorld();
    const entities: Entity[] = [];
    for (let i = 0; i < COUNT; i++) {
      entities.push(
        world.spawn(Position({ x: i + 0.5, y: 0.25 }), Link({ to: (i * 7) & (COUNT - 1) }))
      );
    }
    const query = createQuery(Position, Link);
    return { world, query, entities };
  };

  bench('each + entity.get(out)', function* () {
    warmWalks();
    const { world, query, entities } = setup();
    const other = Position.record();
    const sums = { x: 0 };
    yield () => {
      sums.x = 0;
      world.query(query).each((_position, link) => {
        entities[link.to].get(Position, other);
        sums.x += other.x + other.y;
      });
    };
    world.destroy();
    return sums.x;
  });

  bench('each + cursor.at', function* () {
    warmWalks();
    const { world, query, entities } = setup();
    const positions = world.query(query).cursor(Position);
    const sums = { x: 0 };
    yield () => {
      sums.x = 0;
      world.query(query).each((_position, link) => {
        const other = positions.at(entities[link.to]);
        sums.x += other.x + other.y;
      });
    };
    world.destroy();
    return sums.x;
  });
  bench('each + position.at', function* () {
    warmWalks();
    const { world, query, entities } = setup();
    const sums = { x: 0 };
    yield () => {
      sums.x = 0;
      world.query(query).each((position, link) => {
        const other = position.at(entities[link.to]);
        sums.x += other.x + other.y;
      });
    };
    world.destroy();
    return sums.x;
  });
});
