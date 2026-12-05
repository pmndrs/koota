import { assert, bench, group } from '@pmndrs/labs';
import { createQuery, createWorld, ordered, relation, trait, type Entity } from 'koota';
import { warmArchetypes } from '../../warm-archetypes';

const Position = trait({ x: 0, y: 0, z: 0 });
const IsPlayer = trait();
const IsActive = trait();

group('relation mutations 10k @relation @mutation', () => {
  bench('relation add + remove', function* () {
    warmArchetypes();
    const Link = relation();
    const world = createWorld();
    const target = world.spawn();
    const pair = Link(target);
    const sources = Array.from({ length: 10_000 }, () => world.spawn());

    yield {
      bench: () => {
        for (let i = 0; i < sources.length; i++) {
          sources[i].add(pair);
          sources[i].remove(pair);
        }
      },
      snapshot: () => {
        assert.equal(sources[9999].has(pair), false);
        assert.equal(world.query(Link('*')).length, 0);
        return sources.length;
      },
    };
    world.destroy();
  });

  for (const mode of ['value', 'callback'] as const) {
    bench(mode === 'value' ? 'relation set' : 'relation set callback', function* () {
      const Link = relation({ store: { weight: 0 } });
      const world = createWorld();
      const target = world.spawn();
      const pair = Link(target);
      const sources = Array.from({ length: 10_000 }, () => world.spawn(pair));
      let frame = 0;

      yield {
        bench: () => {
          frame ^= 1;
          for (let i = 0; i < sources.length; i++) {
            sources[i].set(
              pair,
              mode === 'callback'
                ? (previous) => ({ weight: previous.weight ^ 1 })
                : { weight: frame }
            );
          }
        },
        snapshot: () => {
          assert.equal(sources[9999].get(pair), { weight: frame });
          return sources.length;
        },
      };
      world.destroy();
    });
  }
});

group('relation queries 10k @relation', () => {
  const ChildOf = relation();

  bench('1 parent query ChildOf(parent)', function* () {
    const world = createWorld();
    const parent = world.spawn(Position);
    for (let i = 0; i < 10_000; i++) {
      world.spawn(Position, ChildOf(parent));
    }

    const result = yield () => world.query(ChildOf(parent));
    assert.equal(result.length, 10_000);
    world.destroy();
  });

  bench('new parent, direct lookup ChildOf(parent) @relation-new-target', function* () {
    warmArchetypes();
    const world = createWorld();
    const parent = world.spawn(Position);
    for (let i = 0; i < 10_000; i++) {
      world.spawn(Position, ChildOf(parent));
    }

    const result = yield () => {
      const target = world.spawn(Position);
      const child = world.spawn(Position, ChildOf(target));
      const length = world.query(ChildOf(target)).length;
      target.destroy();
      child.destroy();
      return length;
    };

    assert.equal(result, 1);
    assert.equal(world.entities.length, 10_002);
    world.destroy();
    return result;
  });

  bench(
    'new parent, create and drop query Position, ChildOf(parent) @relation-new-target',
    function* () {
      warmArchetypes();
      const world = createWorld();
      const parent = world.spawn(Position);
      for (let i = 0; i < 10_000; i++) {
        world.spawn(Position, ChildOf(parent));
      }

      const result = yield () => {
        const target = world.spawn(Position);
        const child = world.spawn(Position, ChildOf(target));
        const length = world.query(Position, ChildOf(target)).length;
        target.destroy();
        child.destroy();
        return length;
      };

      assert.equal(result, 1);
      assert.equal(world.entities.length, 10_002);
      world.destroy();
      return result;
    }
  );

  bench('100 parents, ChildOf(*)', function* () {
    const world = createWorld();
    const parents: Entity[] = [];
    for (let i = 0; i < 100; i++) {
      parents.push(world.spawn(Position));
    }
    for (let i = 0; i < 10_000; i++) {
      world.spawn(Position, ChildOf(parents[i % 100]));
    }

    const result = yield () => world.query(ChildOf('*'));

    world.destroy();
    return result.length;
  });

  bench('100 parents, ChildOf(parent)', function* () {
    const world = createWorld();
    const parents: Entity[] = [];
    for (let i = 0; i < 100; i++) {
      parents.push(world.spawn(Position));
    }
    for (let i = 0; i < 10_000; i++) {
      world.spawn(Position, ChildOf(parents[i % 100]));
    }

    const queryTarget = parents[0];
    const result = yield () => world.query(ChildOf(queryTarget));

    world.destroy();
    return result.length;
  });
});

group('relation target filters 10k @relation @query', () => {
  const ChildOf = relation();

  const buildWorld = () => {
    const world = createWorld();
    const parents: Entity[] = [];

    for (let i = 0; i < 100; i++) {
      const traits: any[] = [Position];
      if (i % 2 === 0) traits.push(IsPlayer);
      if (i % 4 === 0) traits.push(IsActive);
      parents.push(world.spawn(...traits));
    }

    for (let i = 0; i < 10_000; i++) {
      world.spawn(Position, ChildOf(parents[i % parents.length]));
    }

    return { world, parents };
  };

  bench('100 parents, query ChildOf(IsPlayer)', function* () {
    const { world } = buildWorld();
    const result = yield () => world.query(ChildOf(IsPlayer));
    world.destroy();
    return result.length;
  });

  bench('100 parents, manual ChildOf(*) filter IsPlayer', function* () {
    const { world } = buildWorld();
    const result = yield () => {
      let count = 0;
      for (const child of world.query(ChildOf('*'))) {
        if (child.targetFor(ChildOf)?.has(IsPlayer)) count++;
      }
      return count;
    };
    world.destroy();
    return result;
  });

  bench('toggle 200 parents with ChildOf(IsPlayer) active', function* () {
    warmArchetypes();
    const world = createWorld();
    const parents: Entity[] = [];

    for (let i = 0; i < 200; i++) {
      if (i % 2 === 0) parents.push(world.spawn(Position, IsPlayer));
      else parents.push(world.spawn(Position));
    }

    for (let i = 0; i < 2_000; i++) {
      world.spawn(Position, ChildOf(parents[i % parents.length]));
    }

    world.query(ChildOf(IsPlayer));

    let enabled = true;
    yield {
      bench: () => {
        enabled = !enabled;
        for (let i = 0; i < parents.length; i++) {
          if ((i % 2 === 0) === enabled) parents[i].add(IsPlayer);
          else parents[i].remove(IsPlayer);
        }
      },
      snapshot: () => {
        const matches = world.query(ChildOf(IsPlayer));
        let hasFirst = false;
        let hasSecond = false;
        for (const child of matches) {
          const parent = child.targetFor(ChildOf);
          if (parent === parents[0]) hasFirst = true;
          if (parent === parents[1]) hasSecond = true;
        }
        return [matches.length, hasFirst, hasSecond];
      },
    };

    world.destroy();
  });
});

/** Changes one child while 1000 other parents each hold a query of their own children. */
group('upkeep among 1000 queried parents x100 @relation @query @upkeep', () => {
  const ChildOf = relation();

  const buildWorld = () => {
    const world = createWorld();
    for (let p = 0; p < 1000; p++) {
      const parent = world.spawn();
      for (let c = 0; c < 10; c++) world.spawn(Position, ChildOf(parent));
      world.query(Position, ChildOf(parent));
    }
    const parent = world.spawn();
    const other = world.spawn();
    const child = world.spawn(Position, ChildOf(parent));
    return { world, parent, other, child };
  };

  bench('add + remove trait on a child', function* () {
    warmArchetypes();
    const { world, child } = buildWorld();
    yield () => {
      for (let i = 0; i < 100; i++) {
        child.remove(Position);
        child.add(Position);
      }
    };
    world.destroy();
  });

  bench('add + remove trait on a child of a queried parent', function* () {
    warmArchetypes();
    const { world, parent, child } = buildWorld();
    world.query(Position, ChildOf(parent));
    yield () => {
      for (let i = 0; i < 100; i++) {
        child.remove(Position);
        child.add(Position);
      }
    };
    world.destroy();
  });

  for (const unrelated of [false, true]) {
    bench(
      unrelated
        ? 'move a child with an unrelated query listener'
        : 'move a child between two parents',
      function* () {
        warmArchetypes();
        const { world, parent, other, child } = buildWorld();
        if (unrelated) world.onEnter([IsActive], () => {});
        const from = ChildOf(parent);
        const to = ChildOf(other);
        yield () => {
          for (let i = 0; i < 50; i++) {
            child.remove(from);
            child.add(to);
            child.remove(to);
            child.add(from);
          }
        };
        world.destroy();
      }
    );
  }

  bench('spawn + destroy a child', function* () {
    warmArchetypes();
    const { world, parent } = buildWorld();
    const pair = ChildOf(parent);
    yield () => {
      for (let i = 0; i < 100; i++) world.spawn(Position, pair).destroy();
    };
    world.destroy();
  });
});

group('relation target lifecycle 1k @relation @lifecycle', () => {
  bench('spawn after 100 destroyed targets', function* () {
    warmArchetypes();
    const ChildOf = relation({ autoDestroy: 'orphan' });
    const Mesh = trait();
    const world = createWorld();

    // Distinct targets keep handle reuse from capping the number of cached queries.
    const targets = Array.from({ length: 100 }, () => world.spawn());
    for (const target of targets) {
      world.spawn(Mesh, ChildOf(target));
      world.query(Mesh, ChildOf(target));
      target.destroy();
    }

    const root = world.spawn();
    const pair = ChildOf(root);
    world.spawn(Mesh, pair).destroy();
    world.query(Mesh, pair);
    const entities: Entity[] = [];

    yield {
      bench: () => {
        for (let i = 0; i < 1000; i++) entities[i] = world.spawn(Mesh, pair);
      },
      snapshot: () => {
        const count = world.query(Mesh, pair).length;
        assert.equal(count, 1000);
        return count;
      },
      after: () => {
        for (const entity of entities) entity.destroy();
        world.query(Mesh, pair);
      },
    };

    world.destroy();
  });

  bench('destroy queried targets among 100 unrelated queries', function* () {
    warmArchetypes();
    const ChildOf = relation();
    const Mesh = trait();
    const world = createWorld();
    world.query(Mesh, ChildOf('*'));

    const targets = Array.from({ length: 100 }, () => world.spawn());
    for (const target of targets) world.query(createQuery(Mesh, ChildOf(target)));

    const entities: Entity[] = [];
    const spawn = () => {
      for (let i = 0; i < 1000; i++) {
        const entity = world.spawn();
        entities[i] = entity;
        world.query(Mesh, ChildOf(entity));
      }
    };
    spawn();

    yield {
      bench: () => {
        for (const entity of entities) entity.destroy();
      },
      snapshot: () => {
        assert.equal(
          entities.every((entity) => !world.has(entity)),
          true
        );
        const count = world.entities.length;
        assert.equal(count, targets.length + 1);
        return count;
      },
      after: spawn,
    };

    world.destroy();
  });
});

group('children of one parent 10k @relation @lifecycle', () => {
  for (const mode of ['relation', 'ordered'] as const) {
    bench(`spawn + destroy children, ${mode}`, function* () {
      warmArchetypes();
      const world = createWorld();
      const ChildOf = relation();
      const Children = ordered(ChildOf);
      const parent = mode === 'ordered' ? world.spawn(Children) : world.spawn();
      const children: Entity[] = [];

      yield {
        bench: () => {
          for (let i = 0; i < 10_000; i++) children[i] = world.spawn(ChildOf(parent));
          for (let i = 0; i < 10_000; i++) children[i].destroy();
        },
        snapshot: () => {
          assert.equal(world.query(ChildOf(parent)).length, 0);
          return children.length;
        },
      };
      world.destroy();
    });

    bench(`spawn children + destroy the parent, ${mode}`, function* () {
      warmArchetypes();
      const world = createWorld();
      const ChildOf = relation({ autoDestroy: 'orphan' });
      const Children = ordered(ChildOf);

      yield {
        bench: () => {
          const parent = mode === 'ordered' ? world.spawn(Children) : world.spawn();
          for (let i = 0; i < 10_000; i++) world.spawn(ChildOf(parent));
          parent.destroy();
        },
        snapshot: () => {
          const count = world.query(ChildOf('*')).length;
          assert.equal(count, 0);
          return count;
        },
      };
      world.destroy();
    });
  }
});

group('relation membership 10k @relation @accessor', () => {
  for (const exclusive of [false, true]) {
    for (const wildcard of [false, true]) {
      bench(
        `${exclusive ? 'exclusive' : 'multiple'} targets, ${wildcard ? 'wildcard' : 'concrete'} has`,
        function* () {
          const Link = relation({ exclusive });
          const world = createWorld();
          const concrete = Link(world.spawn());
          const pair = wildcard ? Link('*') : concrete;
          const entities = Array.from({ length: 10_000 }, (_, i) => {
            const entity = world.spawn(concrete);
            if (i % 2) entity.remove(concrete);
            return entity;
          });
          const count = yield () => {
            let count = 0;
            for (let i = 0; i < entities.length; i++) {
              if (entities[i].has(pair)) count++;
            }
            return count;
          };
          assert.equal(count, 5000);
          world.destroy();
        }
      );
    }
  }
  bench('multiple targets, filter has', function* () {
    const Link = relation();
    const world = createWorld();
    const targets = Array.from({ length: 100 }, (_, i) =>
      i % 2 ? world.spawn() : world.spawn(IsActive)
    );
    const entities = Array.from({ length: 10_000 }, (_, i) => world.spawn(Link(targets[i % 100])));
    const pair = Link(IsActive);
    const count = yield () => {
      let count = 0;
      for (let i = 0; i < entities.length; i++) {
        if (entities[i].has(pair)) count++;
      }
      return count;
    };
    assert.equal(count, 5000);
    world.destroy();
  });
});

group('relation data 10k @relation @accessor', () => {
  const Attached = relation({ store: { offset: [0, 0, 0], weight: 1 } });

  bench('exclusive targetFor', function* () {
    const world = createWorld();
    const Parent = relation({ exclusive: true });
    const parents = Array.from({ length: 100 }, () => world.spawn());
    const children = Array.from({ length: 10_000 }, (_, i) => world.spawn(Parent(parents[i % 100])));
    const result = yield () => {
      let sum = 0;
      for (const child of children) sum += child.targetFor(Parent)!;
      return sum;
    };
    assert.equal(result, parents.reduce((sum, parent) => sum + parent, 0) * 100);
    world.destroy();
  });

  bench('relation get', function* () {
    const world = createWorld();
    const pair = Attached(world.spawn());
    const children = Array.from({ length: 10_000 }, () => world.spawn(pair));
    const sum = yield () => {
      let sum = 0;
      for (let i = 0; i < children.length; i++) sum += children[i].get(pair)!.weight;
      return sum;
    };
    assert.equal(sum, 10_000);
    world.destroy();
  });
});
