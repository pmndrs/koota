/**
 * Traits that come and go on entities that carry data.
 *
 * Every bench has 10k entities that hold three data traits for life. A fourth trait is the
 * dynamic one: a tag or a small record that is added, removed, asked about and walked by. The
 * first group declares no storage for it, so it lives in the table and every change moves a row.
 * The second stores it by entity id, which is the declaration these cases are meant for.
 *
 * A build that stores every trait by entity id runs both groups the same way, so it shows what
 * the declared group should cost.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, Not, Or, Self, trait, type Entity } from 'koota';
import { warmArchetypes } from '../../warm-archetypes';

const COUNT = 10_000;

const Position = trait({ x: 0, y: 0, z: 0 });
const Velocity = trait({ x: 1, y: 1, z: 1 });
const Health = trait({ value: 100 });

type Vector = { x: number; y: number; z: number };

function benchDynamicTraits(declared: boolean) {
  const stored = <T extends { setStorage(storage: 'sparse'): T }>(dynamic: T) =>
    declared ? dynamic.setStorage('sparse') : dynamic;

  const populate = () => {
    const world = createWorld();
    const entities: Entity[] = [];
    for (let i = 0; i < COUNT; i++) entities.push(world.spawn(Position({ x: i }), Velocity, Health));
    return { world, entities };
  };

  for (const queries of [0, 1, 9]) {
    bench(`tag add + remove, ${queries} queries not read`, function* () {
      warmArchetypes();
      const Tag = stored(trait());
      const { world, entities } = populate();
      for (let i = 0; i < queries; i++)
        world.query(Tag, ...[Position, Velocity, Health].slice(0, i % 4));

      yield {
        step: () => {
          for (let i = 0; i < COUNT; i++) entities[i].add(Tag);
          for (let i = 0; i < COUNT; i++) entities[i].remove(Tag);
        },
        snapshot: () => world.query(Tag).length,
      };
      world.destroy();
    });
  }

  bench('tag add + remove, 4 queries with hooks', function* () {
    warmArchetypes();
    const Tag = stored(trait());
    const { world, entities } = populate();
    let entered = 0;
    for (const params of [[Tag], [Tag, Position], [Tag, Velocity], [Tag, Health]]) {
      world.onEnter(params, () => {
        entered++;
      });
    }

    yield {
      step: () => {
        for (let i = 0; i < COUNT; i++) entities[i].add(Tag);
        for (let i = 0; i < COUNT; i++) entities[i].remove(Tag);
      },
      snapshot: () => {
        assert.equal(entered % (4 * COUNT), 0);
        return world.query(Tag).length;
      },
    };
    world.destroy();
  });

  bench('record add + remove', function* () {
    warmArchetypes();
    const Burn = stored(trait({ damage: 1, left: 8 }));
    const { world, entities } = populate();

    yield {
      step: () => {
        for (let i = 0; i < COUNT; i++) entities[i].add(Burn({ damage: 2, left: 4 }));
        for (let i = 0; i < COUNT; i++) entities[i].remove(Burn);
      },
      snapshot: () => world.query(Burn).length,
    };
    world.destroy();
  });

  for (const followed of [false, true]) {
    const listeners = followed ? 'hooks on the data traits' : 'no hooks';
    bench(`3 traits at once, add + remove, ${listeners}`, function* () {
      warmArchetypes();
      const Burn = stored(trait({ damage: 1, left: 8 }));
      const Slow = stored(trait({ factor: 0.5 }));
      const Stunned = stored(trait());
      const { world, entities } = populate();
      let events = 0;
      if (followed)
        for (const Data of [Position, Velocity, Health]) world.onAdd(Data, () => events++);

      yield {
        step: () => {
          for (let i = 0; i < COUNT; i++) {
            entities[i].add(Burn({ damage: 2, left: 4 }), Slow, Stunned);
          }
          for (let i = 0; i < COUNT; i++) entities[i].remove(Burn, Slow, Stunned);
        },
        snapshot: () => {
          assert.equal(events, 0);
          return world.query(Burn).length;
        },
      };
      world.destroy();
    });
  }

  bench('spawn with a tag, then destroy', function* () {
    warmArchetypes();
    const Tag = stored(trait());
    const { world } = populate();
    const born: Entity[] = Array.from({ length: COUNT });
    const fill = () => {
      for (let i = 0; i < COUNT; i++) born[i] = world.spawn(Position, Velocity, Health, Tag);
    };
    const empty = () => {
      for (let i = 0; i < COUNT; i++) born[i].destroy();
    };
    // One round first, so the rows the bench spawns into are already there.
    fill();
    empty();

    yield {
      step: () => {
        fill();
        empty();
      },
      snapshot: () => world.query(Tag).length,
    };
    world.destroy();
  });

  bench('has a tag, by entity', function* () {
    const Tag = stored(trait());
    const { world, entities } = populate();
    for (let i = 0; i < COUNT; i += 2) entities[i].add(Tag);

    const held = yield () => {
      let count = 0;
      for (let i = 0; i < COUNT; i++) if (entities[i].has(Tag)) count++;
      return count;
    };
    assert.equal(held, COUNT / 2);
    world.destroy();
  });

  bench('get and set a record, by entity', function* () {
    const Burn = stored(trait({ damage: 1, left: 8 }));
    const { world, entities } = populate();
    for (let i = 0; i < COUNT; i++) entities[i].add(Burn);

    yield {
      step: () => {
        for (let i = 0; i < COUNT; i++) {
          const burn = entities[i].get(Burn)!;
          entities[i].set(Burn, { damage: burn.damage, left: burn.left + 1 });
        }
      },
      snapshot: () => entities[0].get(Burn)!.damage,
    };
    world.destroy();
  });

  // The walks below follow a change to the dynamic trait, as they do in a frame that flips flags.
  // One entity in eight holds it, in an order unlike the order of spawning.
  const scatter = (entities: Entity[], add: (entity: Entity) => void) => {
    for (let i = 0; i < COUNT / 8; i++) add(entities[(i * 7919) % COUNT]);
  };

  bench('walk picked by a tag', function* () {
    warmArchetypes();
    const Tag = stored(trait());
    const { world, entities } = populate();
    scatter(entities, (entity) => entity.add(Tag));
    const spare = entities[1];
    function move(position: Vector, velocity: Vector) {
      position.x += velocity.x;
    }

    yield {
      step: () => {
        spare.add(Tag);
        spare.remove(Tag);
        world.query(Position, Velocity, Tag).each(move);
      },
      snapshot: () => world.query(Position, Velocity, Tag).length,
    };
    world.destroy();
  });

  bench('walk that reads a record with table data', function* () {
    warmArchetypes();
    const Burn = stored(trait({ damage: 1, left: 8 }));
    const { world, entities } = populate();
    scatter(entities, (entity) => entity.add(Burn));
    const spare = entities[1];
    function burn(health: { value: number }, burning: { damage: number; left: number }) {
      health.value -= burning.damage;
    }

    yield {
      step: () => {
        spare.add(Burn);
        spare.remove(Burn);
        world.query(Health, Burn).each(burn);
      },
      snapshot: () => world.query(Health, Burn).length,
    };
    world.destroy();
  });

  bench('walk that leaves a tag out', function* () {
    warmArchetypes();
    const Tag = stored(trait());
    const { world, entities } = populate();
    scatter(entities, (entity) => entity.add(Tag));
    const spare = entities[1];
    function move(position: Vector, velocity: Vector) {
      position.x += velocity.x;
    }

    yield {
      step: () => {
        spare.add(Tag);
        spare.remove(Tag);
        world.query(Position, Velocity, Not(Tag)).each(move);
      },
      snapshot: () => world.query(Position, Velocity, Not(Tag)).length,
    };
    world.destroy();
  });

  bench('walk picked by either of two tags', function* () {
    warmArchetypes();
    const First = stored(trait());
    const Second = stored(trait());
    const { world, entities } = populate();
    scatter(entities, (entity) => entity.add(First));
    for (let i = 0; i < COUNT / 8; i++) entities[(i * 6007 + 3) % COUNT].add(Second);
    const spare = entities[1];
    function move(position: Vector) {
      position.x += 1;
    }

    yield {
      step: () => {
        spare.add(First);
        spare.remove(First);
        world.query(Position, Or(First, Second)).each(move);
      },
      snapshot: () => world.query(Position, Or(First, Second)).length,
    };
    world.destroy();
  });

  bench('count and first after a change', function* () {
    warmArchetypes();
    const Tag = stored(trait());
    const { world, entities } = populate();
    scatter(entities, (entity) => entity.add(Tag));
    const spare = entities[1];
    let total = 0;

    yield {
      step: () => {
        spare.add(Tag);
        spare.remove(Tag);
        total += world.query(Position, Tag).length;
        total += world.queryFirst(Position, Tag) ?? 0;
      },
      snapshot: () => world.query(Position, Tag).length,
    };
    world.destroy();
  });

  bench('for of after a change', function* () {
    warmArchetypes();
    const Tag = stored(trait());
    const { world, entities } = populate();
    scatter(entities, (entity) => entity.add(Tag));
    const spare = entities[1];
    let total = 0;

    yield {
      step: () => {
        spare.add(Tag);
        spare.remove(Tag);
        for (const entity of world.query(Position, Tag)) total += entity;
      },
      snapshot: () => world.query(Position, Tag).length,
    };
    world.destroy();
  });

  bench('shed a tag inside the walk picked by it', function* () {
    warmArchetypes();
    const Tag = stored(trait());
    const { world, entities } = populate();
    function shed(_position: Vector, entity: Entity) {
      entity.remove(Tag);
    }

    yield {
      step: () => {
        scatter(entities, (entity) => entity.add(Tag));
        world.query(Position, Tag, Self).each(shed);
      },
      snapshot: () => world.query(Position, Tag).length,
    };
    world.destroy();
  });
}

group('dynamic traits 10k @dynamic-traits', () => benchDynamicTraits(false));
group('dynamic traits 10k, stored by entity id @dynamic-traits @declared', () =>
  benchDynamicTraits(true)
);
