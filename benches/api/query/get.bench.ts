import { bench, group } from '@pmndrs/labs';
import { createWorld, Index, query, Read, record, trait, type Entity } from 'koota';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';

const Position = trait({ x: 0, y: 0 });
const Link = trait({ to: 0 });

/**
 * Each entity reads the position of another it links to, as a child reads its parent's. The rows
 * differ only in how that read is made.
 *
 * Every callback is made once and keeps what it read by its place in the walk. A callback made
 * for each walk that reads a const from outside stops V8 from hoisting anything out of the loop,
 * which costs a row more than the read measured here. A total kept outside the callback would
 * make every step wait on the one before it.
 */
group(`read another entity in a walk ${COUNT} @query @query-walk @get`, () => {
  const setup = () => {
    const world = createWorld();
    const entities: Entity[] = [];
    for (let i = 0; i < COUNT; i++) {
      entities.push(
        world.spawn(Position({ x: i + 0.5, y: 0.25 }), Link({ to: (i * 7) & (COUNT - 1) }))
      );
    }
    const nodes = query(Position, Link, Index);
    const seen: number[] = Array.from({ length: COUNT }, () => 0.5);
    const checksum = () => {
      world.destroy();
      return seen.reduce((sum, value) => sum + value, 0);
    };
    return { world, nodes, entities, seen, checksum };
  };

  bench('entity.get(Position)', { batch: true }, function* () {
    warmWalks();
    const { world, nodes, entities, seen, checksum } = setup();
    const read = (_position: unknown, link: { to: number }, i: number) => {
      const other = entities[link.to].get(Position)!;
      seen[i] = other.x + other.y;
    };
    yield () => {
      world.query(nodes).each(read);
    };
    return { snapshot: checksum() };
  });

  bench('entity.get(Position, out)', { batch: true }, function* () {
    warmWalks();
    const { world, nodes, entities, seen, checksum } = setup();
    const other = record(Position);
    const read = (_position: unknown, link: { to: number }, i: number) => {
      entities[link.to].get(Position, other);
      seen[i] = other.x + other.y;
    };
    yield () => {
      world.query(nodes).each(read);
    };
    return { snapshot: checksum() };
  });

  bench('world.get(entity, Position, out)', { batch: true }, function* () {
    warmWalks();
    const { world, nodes, entities, seen, checksum } = setup();
    const other = record(Position);
    const read = (_position: unknown, link: { to: number }, i: number) => {
      world.get(entities[link.to], Position, other);
      seen[i] = other.x + other.y;
    };
    yield () => {
      world.query(nodes).each(read);
    };
    return { snapshot: checksum() };
  });

  bench('view.get(entity)', { batch: true }, function* () {
    warmWalks();
    const { world, nodes, entities, seen, checksum } = setup();
    const positions = world.query(nodes).select(Read(Position));
    const read = (_position: unknown, link: { to: number }, i: number) => {
      const other = positions.get(entities[link.to]);
      seen[i] = other.x + other.y;
    };
    yield () => {
      world.query(nodes).each(read);
    };
    return { snapshot: checksum() };
  });

  // A system that runs in two worlds makes its callback for each, so the call sees two lookups
  bench('view.get(entity) with two worlds', { batch: true }, function* () {
    warmWalks();
    const { world, nodes, entities, seen, checksum } = setup();
    const second = setup();
    const reader = (positions: { get(entity: Entity): { x: number; y: number } }, from: Entity[]) => {
      return (_position: unknown, link: { to: number }, i: number) => {
        const other = positions.get(from[link.to]);
        seen[i] = other.x + other.y;
      };
    };
    const warm = reader(second.world.query(nodes).select(Read(Position)), second.entities);
    for (let i = 0; i < 16; i++) second.world.query(nodes).each(warm);
    second.world.destroy();
    const read = reader(world.query(nodes).select(Read(Position)), entities);
    yield () => {
      world.query(nodes).each(read);
    };
    return { snapshot: checksum() };
  });

  bench('view.get(entity) of two traits', { batch: true }, function* () {
    warmWalks();
    const { world, nodes, entities, seen, checksum } = setup();
    const linked = world.query(nodes).select(Read(Position, Link));
    const read = (_position: unknown, link: { to: number }, i: number) => {
      const [other, otherLink] = linked.get(entities[link.to]);
      seen[i] = other.x + other.y + otherLink.to;
    };
    yield () => {
      world.query(nodes).each(read);
    };
    return { snapshot: checksum() };
  });
});
