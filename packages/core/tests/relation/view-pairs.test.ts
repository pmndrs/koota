import { describe, expect, it, vi } from 'vitest';
import {
  createChanged,
  createWorld,
  identifier,
  Not,
  ordered,
  relation,
  trait,
  type ConfigurableTrait,
  type Entity,
  type World,
} from '../../src';

type Terms = Parameters<Entity['remove']>;

/** Two worlds with the same units, changed as a view in one and entity by entity in the other. */
function twins(setup?: (world: World) => void) {
  const Unit = trait();
  const Tags = [trait(), trait({ x: 0 }), trait().setStorage('sparse')];
  const worlds = [createWorld(), createWorld()].map((world, w) => {
    setup?.(world);
    const targets = Array.from({ length: 3 }, () => world.spawn());
    const units = Array.from({ length: 90 }, (_, i) => world.spawn(Unit, Tags[i % 3]));
    // A view goes on with the other entities when one fails.
    const each = (change: (entity: Entity) => void) => {
      const failures: unknown[] = [];
      for (const entity of world.query(Unit).toArray()) {
        try {
          change(entity);
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length !== 0) throw failures[0];
    };
    return {
      world,
      targets,
      units,
      add(...traits: ConfigurableTrait[]) {
        if (w === 0) world.query(Unit).add(...traits);
        else each((entity) => entity.add(...traits));
      },
      remove(...traits: Terms) {
        if (w === 0) world.query(Unit).remove(...traits);
        else each((entity) => entity.remove(...traits));
      },
    };
  });
  type Twin = (typeof worlds)[number];
  return {
    Unit,
    /** Applies one change to both worlds and compares what each reads afterwards. */
    both(change: (twin: Twin) => unknown, read: (twin: Twin) => unknown) {
      const [view, single] = worlds.map((twin) => {
        change(twin);
        return read(twin);
      });
      expect(view).toEqual(single);
      return view;
    },
    end: () => worlds.forEach(({ world }) => world.destroy()),
  };
}

describe('Pairs added to and removed from a view', () => {
  it.each([
    ['shared', {}],
    ['exclusive', { exclusive: true }],
    ['shared, with a record', { store: { weight: 3, at: [1, 2] } }],
    ['exclusive, with a record', { exclusive: true, store: { weight: 3, at: [1, 2] } }],
    ['exclusive, dying with the target', { exclusive: true, autoDestroy: 'orphan' }],
    ['shared, with a made record', { store: { weight: () => 4 } }],
  ])('match pairs changed one by one: %s', (_, definition) => {
    const Link = relation(definition as { store: { weight: number } });
    const Extra = trait({ y: 1 });
    type Twin = Parameters<Parameters<ReturnType<typeof twins>['both']>[0]>[0];
    const steps: ((twin: Twin) => void)[] = [
      ({ add, targets }) => add(Link(targets[0])),
      // A pair that is there keeps its record.
      ({ add, targets, units }) => {
        units[7].set(Link(targets[0]), { weight: 9 });
        add(Link(targets[0]));
      },
      // Some already have the pair, some another and some none.
      ({ add, targets, units }) => {
        units.forEach((unit, i) => i % 4 === 0 && unit.remove(Link('*')));
        units.forEach((unit, i) => i % 5 === 0 && unit.add(Link(targets[1])));
        add(Extra, Link(targets[1]));
      },
      ({ add, targets }) => add(Link(targets[2]), Link(targets[0])),
      ({ remove, targets }) => remove(Link(targets[1])),
      ({ remove, targets }) => remove(Link(targets[0]), Extra),
      ({ remove, targets }) => remove(Link(targets[2])),
      ({ add, targets, units }) => {
        units.forEach((unit, i) => i % 3 === 0 && unit.add(Link(targets[i % 2])));
        add(Link(targets[1]));
      },
      ({ remove }) => remove(Link('*')),
      // What is left behind has to serve the next pairs and the death of a unit and a target.
      ({ add, targets }) => add(Link(targets[0]), Link(targets[1])),
      ({ units }) => units[3].destroy(),
      ({ targets }) => targets[0].destroy(),
      ({ targets }) => targets[1].destroy(),
    ];
    // Reading makes queries of the relation, which are told of every later pair, so each number of
    // steps starts from new worlds.
    for (let count = 1; count <= steps.length; count++) {
      const { both, end } = twins();
      both(
        (twin) => steps.slice(0, count).forEach((step) => step(twin)),
        ({ world, targets, units }) => {
          const alive = units.filter((unit) => unit.isAlive());
          const live = targets.filter((target) => target.isAlive());
          return {
            units: alive.map((unit) => [
              unit.has(Link('*')),
              unit.has(Extra),
              unit.targetsFor(Link).map((target) => targets.indexOf(target)),
              live.map((target) => [unit.has(Link(target)), unit.get(Link(target))]),
            ]),
            sources: live.map((target) => [...world.query(Link(target))].length),
            linked: world.query(Link('*')).length,
          };
        }
      );
      end();
    }
  });

  it('are told to hooks, queries, ordered lists and trackers in view order', () => {
    const MemberOf = relation({ store: { rank: 1 } });
    const Members = ordered(MemberOf);
    const Name = identifier();
    const Changed = createChanged();
    for (const listener of [
      'hook',
      'query',
      'pair query',
      'negated query',
      'key query',
      'list',
      'tracker',
    ]) {
      const log = vi.fn();
      const logs: unknown[][] = [];
      const { Unit, both, end } = twins();
      const listen = ({ world, targets, units }: Parameters<Parameters<typeof both>[0]>[0]) => {
        const at = (entity: Entity) => units.indexOf(entity);
        if (listener === 'hook') {
          world.onAdd(MemberOf, (entity, target) => log(at(entity), targets.indexOf(target)));
          world.onRemove(MemberOf, (entity) =>
            log('-', at(entity), entity.get(MemberOf(targets[0])))
          );
        }
        if (listener === 'query') world.onEnter([MemberOf('*')], (entity) => log(at(entity)));
        if (listener === 'pair query')
          world.onEnter([MemberOf(targets[0])], (entity) => log(at(entity)));
        if (listener === 'negated query') {
          world.onExit([Unit, Not(MemberOf(targets[0]))], (entity) => log(at(entity)));
        }
        if (listener === 'key query') {
          units[5].add(Name('five'));
          world.onEnter([Name('five'), MemberOf(targets[0])], (entity) => log(at(entity)));
        }
        if (listener === 'list') targets[0].add(Members);
        if (listener === 'tracker') world.query(Changed(MemberOf)).toArray();
      };
      const read = ({ world, targets, units }: Parameters<Parameters<typeof both>[0]>[0]) => {
        const calls = log.mock.calls.splice(0);
        logs.push(calls);
        return [
          calls,
          targets[0].get(Members)?.map((entity) => units.indexOf(entity)),
          listener === 'tracker' &&
            world
              .query(Changed(MemberOf))
              .toArray()
              .map((e) => units.indexOf(e)),
        ];
      };
      both(listen, () => 0);
      both(({ add, targets }) => add(MemberOf(targets[0])), read);
      both(({ remove, targets }) => remove(MemberOf(targets[0])), read);
      if (listener === 'hook') expect(logs.map((calls) => calls.length)).toEqual([90, 90, 90, 90]);
      if (listener.includes('query')) {
        expect(logs[0]).toHaveLength(listener === 'key query' ? 1 : 90);
      }
      end();
    }
  });

  it('keep queries of the pair that already exist up to date', () => {
    const MemberOf = relation();
    const { both, end } = twins();
    both(
      ({ add, remove, targets, world }) => {
        const [first, second] = targets.map((target) => world.query(MemberOf(target)));
        const none = world.query(MemberOf('*'));
        add(MemberOf(targets[0]));
        const counts = [first.length, second.length, none.length];
        add(MemberOf(targets[1]));
        remove(MemberOf(targets[0]));
        expect([...counts, first.length, second.length, none.length]).toEqual([90, 0, 90, 0, 90, 90]);
      },
      () => 0
    );
    end();
  });

  it('keep the keys a relation scopes unique', () => {
    const ChildOf = relation({ exclusive: true });
    const Name = identifier({ scope: ChildOf });
    const { both, end } = twins();
    both(
      ({ add, targets, units }) => {
        units[4].add(Name('a'));
        units[8].add(Name('b'));
        units[9].add(Name('c'), ChildOf(targets[1]));
        add(ChildOf(targets[0]));
      },
      ({ world, targets, units }) =>
        ['a', 'b', 'c'].map((name) => units.indexOf(world.lookup(targets[0], Name(name))!))
    );
    end();
  });

  it('are told to hooks installed as the relation is registered', () => {
    const MemberOf = relation();
    const Extra = trait();
    const { Unit, both, end } = twins();
    const added = vi.fn();
    both(
      ({ add, targets, world }) => {
        world.query(Unit).add(Extra);
        world.query(Unit).remove(Extra);
        const stop = world.onTraitRegistered(() => {
          stop();
          world.onAdd(Extra, () => added('trait'));
          world.onAdd(MemberOf, () => added('pair'));
        });
        add(Extra, MemberOf(targets[0]));
      },
      () => added.mock.calls.splice(0).length
    );
    end();
  });

  it('read the values given with a pair once for each entity', () => {
    const Link = relation({ store: { weight: 0 } });
    const { both, end } = twins();
    both(
      ({ add, targets }) => {
        let reads = 0;
        add(
          Link(targets[0], {
            get weight() {
              return ++reads;
            },
          })
        );
        expect(reads).toBe(90);
      },
      ({ units, targets }) => units.map((unit) => unit.get(Link(targets[0])))
    );
    end();
  });

  it('go on with the other entities when a default fails for one', () => {
    const made = vi.fn(() => 1);
    const Link = relation({ store: { id: made } });
    const { both, end } = twins();
    both(
      ({ add, targets, units }) => {
        made.mockClear();
        made.mockImplementationOnce(() => {
          throw new Error('no id');
        });
        try {
          add(Link(targets[0]));
        } catch (error) {
          expect((error as Error).message).toBe('no id');
        }
        expect(made).toHaveBeenCalledTimes(90);
        expect(units.filter((unit) => unit.has(Link(targets[0])))).toHaveLength(89);
      },
      ({ units, targets }) => units.map((unit) => unit.get(Link(targets[0])))
    );
    end();
  });

  it('refuse a target that is gone and the wildcard', () => {
    const MemberOf = relation();
    const world = createWorld();
    const Unit = trait();
    const unit = world.spawn(Unit);
    const target = world.spawn();
    target.destroy();
    expect(() => world.query(Unit).add(MemberOf(target))).toThrow();
    expect(() => world.query(Unit).add(MemberOf('*'))).toThrow('RELATION_TARGET');
    expect(unit.has(MemberOf('*'))).toBe(false);
    world.query(Unit).remove(MemberOf(target));
    world.destroy();
  });

  it('reach a unit that is its own target and one that dies in a hook of the same command', () => {
    const Follows = relation({ exclusive: true, autoDestroy: 'orphan' });
    const world = createWorld();
    const Unit = trait();
    const units = [world.spawn(Unit), world.spawn(Unit), world.spawn(Unit)];
    world.query(Unit).add(Follows(units[1]));
    expect(units.map((unit) => unit.targetFor(Follows))).toEqual([units[1], units[1], units[1]]);
    units[1].destroy();
    expect(units.map((unit) => unit.isAlive())).toEqual([false, false, false]);
    world.destroy();
  });
});
