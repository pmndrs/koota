import { describe, expect, it } from 'vitest';
import { createWorld, relation, trait, unpackEntity, type Entity } from '../../src';
import { createWorld as createIsolatedWorld } from '../../src/isolated';

describe.each([
  ['a world with entity methods', createWorld],
  ['an isolated world', createIsolatedWorld],
])('Destroy order in %s', (_, create) => {
  it('runs remove and exit hooks in the order traits were defined, whoever used them first', () => {
    const A = trait();
    const B = trait({ value: 0 });
    const C = trait().setStorage('sparse');
    const D = trait();
    function run(observe: boolean) {
      const world = create();
      const events: string[] = [];
      if (observe) expect(world.query(D, C, B)).toHaveLength(0);
      for (const [name, member] of Object.entries({ A, B, C, D })) {
        world.onRemove(member, () => events.push(`remove ${name}`));
        world.onExit([member], () => events.push(`exit ${name}`));
      }
      world.destroy(world.spawn(D, C, B, A));
      world.destroy();
      return events;
    }

    const events = ['remove A', 'remove B', 'remove C', 'remove D'];
    events.push('exit A', 'exit B', 'exit C', 'exit D');
    expect(run(false)).toEqual(events);
    expect(run(true)).toEqual(events);
  });

  it.each(['source', 'target'] as const)(
    'destroys what a %s cascade reaches in the same order after an early relation query',
    (autoDestroy) => {
      const A = relation({ autoDestroy });
      const B = relation({ autoDestroy });
      function run(observe: boolean) {
        const world = create();
        if (observe) expect(world.query(B('*'))).toHaveLength(0);
        const names = new Map<Entity, string>();
        const [parent, left, right] = ['parent', 'left', 'right'].map((name) => {
          const entity = world.spawn();
          names.set(entity, name);
          return entity;
        });
        if (autoDestroy === 'source') {
          world.add(left, A(parent));
          world.add(right, B(parent));
        } else {
          world.add(parent, A(left));
          world.add(parent, B(right));
        }
        const order: (string | undefined)[] = [];
        world.onEntityDestroy((entity) => order.push(names.get(entity)));
        world.destroy(parent);
        world.destroy();
        return order;
      }

      const order = run(false);
      expect(order).toHaveLength(3);
      expect(run(true)).toEqual(order);
    }
  );

  it('reuses entity ids in the same order when a listener watches a partial destroy', () => {
    const Body = trait();
    function run(observe: boolean) {
      const world = create();
      if (observe) world.onEntityDestroy(() => {});
      const idOf = (entity: Entity) => unpackEntity(entity).entityId;
      const first = Array.from({ length: 5 }, () => idOf(world.spawn(Body)));
      world.query(Body).destroy(3);
      const reused = Array.from({ length: 3 }, () => first.indexOf(idOf(world.spawn())));
      world.destroy();
      return reused;
    }

    expect(run(true)).toEqual(run(false));
    expect(run(false)).not.toContain(-1);
  });
});
