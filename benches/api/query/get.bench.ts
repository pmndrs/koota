import { bench, group } from '@pmndrs/labs';
import { access, createQuery, createWorld, record, trait, type Entity } from 'koota';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';

const Position = trait({ x: 0, y: 0 });
const Link = trait({ to: 0 });
const positions = access(Position);
const links = access(Link);

/** Each entity reads the position of another it links to, as a child reads its parent's. */
group(`read linked entity ${COUNT} @query @query-walk @get`, () => {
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

  bench('each + entity.get(Position)', function* () {
    warmWalks();
    const { world, query, entities } = setup();
    const sums = { x: 0 };
    yield () => {
      sums.x = 0;
      world.query(query).each((_position, link) => {
        const other = entities[link.to].get(Position)!;
        sums.x += other.x + other.y;
      });
    };
    world.destroy();
    return sums.x;
  });

  bench('each + entity.get(out)', function* () {
    warmWalks();
    const { world, query, entities } = setup();
    const other = record(Position);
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

  bench('each + world.get(out)', function* () {
    warmWalks();
    const { world, query, entities } = setup();
    const other = record(Position);
    const sums = { x: 0 };
    yield () => {
      sums.x = 0;
      world.query(query).each((_position, link) => {
        world.get(entities[link.to], Position, other);
        sums.x += other.x + other.y;
      });
    };
    world.destroy();
    return sums.x;
  });

  bench('each + access.read', function* () {
    warmWalks();
    const { world, query, entities } = setup();
    const sums = { x: 0 };
    yield () => {
      sums.x = 0;
      world.query(query).each((_position, link) => {
        const other = positions.read(world, entities[link.to]);
        sums.x += other.x + other.y;
      });
    };
    world.destroy();
    return sums.x;
  });

  bench('each + access.readInto', function* () {
    warmWalks();
    const { world, query, entities } = setup();
    const out = record(Position);
    const sums = { x: 0 };
    yield () => {
      sums.x = 0;
      world.query(query).each((_position, link) => {
        const other = positions.readInto(world, entities[link.to], out);
        sums.x += other.x + other.y;
      });
    };
    world.destroy();
    return sums.x;
  });

  bench('each + access.read of two traits', function* () {
    warmWalks();
    const { world, query, entities } = setup();
    const sums = { x: 0 };
    yield () => {
      sums.x = 0;
      world.query(query).each((_position, link) => {
        const entity = entities[link.to];
        const other = positions.read(world, entity);
        sums.x += other.x + other.y + links.read(world, entity).to;
      });
    };
    world.destroy();
    return sums.x;
  });
  bench('each + view.get', function* () {
    warmWalks();
    const { world, query, entities } = setup();
    const bodies = createQuery(Position);
    const sums = { x: 0 };
    yield () => {
      sums.x = 0;
      const others = world.query(bodies);
      world.query(query).each((_position, link) => {
        const other = others.get(entities[link.to]);
        sums.x += other.x + other.y;
      });
    };
    world.destroy();
    return sums.x;
  });

  bench('each + view.get reused output', function* () {
    warmWalks();
    const { world, query, entities } = setup();
    const bodies = createQuery(Position);
    const out = record(Position);
    const sums = { x: 0 };
    yield () => {
      sums.x = 0;
      const others = world.query(bodies);
      world.query(query).each((_position, link) => {
        const other = others.get(entities[link.to], out);
        sums.x += other.x + other.y;
      });
    };
    world.destroy();
    return sums.x;
  });

  bench('each + view.get of two traits', function* () {
    warmWalks();
    const { world, query, entities } = setup();
    const sums = { x: 0 };
    yield () => {
      sums.x = 0;
      const others = world.query(query);
      others.each((_position, link) => {
        const [other, otherLink] = others.get(entities[link.to]);
        sums.x += other.x + other.y + otherLink.to;
      });
    };
    world.destroy();
    return sums.x;
  });
});
