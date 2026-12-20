import { describe, expect, it } from 'vitest';
import {
  createWorld,
  identifier,
  machine,
  Not,
  relation,
  trait,
  unpackEntity,
  type Entity,
} from '../../src';
import { createWorld as createIsolatedWorld } from '../../src/isolated';
import { hasNativeGc, waitForFinalization } from '../utils/gc';

describe.each([
  ['a world with entity methods', createWorld],
  ['an isolated world', createIsolatedWorld],
])('Destroy order in %s', (_, create) => {
  it('runs remove and exit hooks in the order traits were defined, whoever used them first', () => {
    const A = trait().setStorage('sparse');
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
      world.destroy(world.spawn(A, B, C, D));
      world.destroy(world.spawn(D, C, B));
      world.destroy();
      return events;
    }

    const all = ['remove A', 'remove B', 'remove C', 'remove D'];
    all.push('exit A', 'exit B', 'exit C', 'exit D');
    const events = [...all, ...all, 'remove B', 'remove C', 'remove D', 'exit B', 'exit C', 'exit D'];
    expect(run(false)).toEqual(events);
    expect(run(true)).toEqual(events);
  });

  it('removes a machine atomically and reports each exit in definition order', () => {
    const Idle = trait();
    const Busy = trait({ job: 0 });
    const Worker = trait();
    const Name = identifier();
    const AssignedTo = relation();
    const Work = machine({ states: { Idle, Busy }, initial: Idle });
    const world = create();
    const target = world.spawn();
    const entity = world.spawn(AssignedTo(target), Name('task'), Worker, Busy({ job: 7 }));
    const events: string[] = [];
    world.onRemove(Work, () => events.push('remove work'));
    world.onRemove(Worker, () => events.push('remove worker'));
    world.onRemove(Busy, () => {
      expect(world.get(entity, Busy)?.job).toBe(7);
      expect(world.has(entity, Work)).toBe(true);
      events.push('remove busy');
    });
    world.onExit([Work], () => events.push('exit work'));
    world.onExit([AssignedTo(target)], () => events.push('exit assigned'));
    world.onExit([Name('task')], () => events.push('exit name'));
    world.onExit([Worker], () => events.push('exit worker'));
    world.onExit([Busy], () => {
      expect(Work.current(world, entity)).toBeUndefined();
      expect(world.has(entity, Work)).toBe(false);
      expect(world.query(Work)).toHaveLength(0);
      events.push('exit busy');
    });
    world.onExit([Busy, Work], () => events.push('exit both'));
    world.onExit([Not(Idle)], () => events.push('exit not idle'));
    world.onTransition(Work, () => events.push('transition'));

    world.destroy(entity);
    expect(events).toEqual([
      'remove busy',
      'remove worker',
      'remove work',
      'exit busy',
      'exit both',
      'exit worker',
      'exit name',
      'exit assigned',
      'exit work',
      'exit not idle',
      'transition',
    ]);
    world.destroy();
  });

  it('discards the pending transition when an intervening exit throws', () => {
    const Busy = trait({ job: 0 });
    const AssignedTo = relation();
    const Work = machine({ states: { Busy }, initial: Busy });
    const world = create();
    const target = world.spawn();
    const other = world.spawn();
    const first = world.spawn(Busy({ job: 1 }), AssignedTo(target));
    const jobs: number[] = [];
    world.onTransition(Work, (_, _from, to, previous) => {
      if (to === undefined) jobs.push(previous!.job);
    });
    world.onExit([AssignedTo(target)], () => {
      throw new Error('exit failed');
    });

    expect(() => world.destroy(first)).toThrow('exit failed');
    expect(world.has(first)).toBe(false);
    const next = world.spawn(Busy({ job: 2 }), AssignedTo(other));
    expect(unpackEntity(next).entityId).toBe(unpackEntity(first).entityId);
    expect(world.targetsFor(next, AssignedTo)).toEqual([other]);
    world.destroy(next);
    expect(jobs).toEqual([2]);
    world.destroy();
  });

  it.skipIf(!hasNativeGc())(
    'releases remove subscribers when the world resets',
    async () => {
      const world = create();
      const released = await waitForFinalization((registry) => {
        const Tag = trait().setStorage('sparse');
        const Value = trait({ value: 0 });
        const listener = () => {};
        registry.register(listener, 'listener');
        world.onRemove(Value, listener);
        world.spawn(Tag, Value);
        world.reset();
      });
      world.destroy();
      expect(released).toBe(true);
    },
    20_000
  );

  it.each(['source', 'target'] as const)(
    'visits %s cascades in relation definition order and siblings newest first',
    (autoDestroy) => {
      const A = relation({ autoDestroy });
      const B = relation({ autoDestroy, exclusive: true });
      for (const observe of [false, true]) {
        const world = create();
        if (observe) expect(world.query(B('*'))).toHaveLength(0);
        const parent = world.spawn();
        const left = world.spawn();
        const right = world.spawn();
        const newer = world.spawn();
        if (autoDestroy === 'source') {
          world.add(left, A(parent));
          world.add(right, B(parent));
          world.add(newer, A(parent));
        } else {
          world.add(parent, A(left), B(right), A(newer));
        }
        const order: Entity[] = [];
        world.onEntityDestroy((entity) => order.push(entity));
        world.destroy(parent);
        expect(order).toEqual(
          autoDestroy === 'source' ? [newer, left, right, parent] : [parent, newer, left, right]
        );
        world.destroy();
      }
    }
  );

  it('reuses entity ids in the same order when a listener watches a partial destroy', () => {
    const Body = trait();
    const Fixed = trait();
    function run(observe: boolean) {
      const world = create();
      if (observe) world.onEntityDestroy(() => {});
      const idOf = (entity: Entity) => unpackEntity(entity).entityId;
      const first = Array.from({ length: 5 }, (_, i) =>
        idOf(i < 3 ? world.spawn(Body) : world.spawn(Body, Fixed))
      );
      world.query(Body).destroy(3);
      const reused = Array.from({ length: 3 }, () => first.indexOf(idOf(world.spawn())));
      world.destroy();
      return reused;
    }

    const reused = run(false);
    expect(reused).not.toContain(-1);
    expect(run(true)).toEqual(reused);
  });
});
