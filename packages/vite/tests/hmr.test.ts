import {
  $compiler,
  createActions,
  createAdded,
  createChanged,
  createQuery,
  createWorld,
  f32,
  identifier,
  machine,
  ordered,
  record,
  relation,
  required,
  system,
  trait,
  type Entity,
  type World,
} from '@koota/core';
import { createWorld as createIsolatedWorld } from '@koota/core/src/isolated';
import { IncompatibleEdit } from '@koota/core/src/replace';
import type { ViewBinding } from '@koota/core/src/view/types';
import { describe, it, expect, vi } from 'vitest';
import { begin } from '../src/client';

function moduleScope() {
  let prune = () => {};
  const hot = {
    data: {},
    prune(stop: () => void) {
      prune = stop;
    },
  };
  return { load: () => begin(hot, '/game.ts'), prune: () => prune() };
}

describe('declaration metadata', () => {
  it('names the relation and identifier traits visible to world inspectors', () => {
    const update = moduleScope().load();
    const world = createWorld();
    const Parent = update.wrap('Parent', 'relation', relation, {
      file: '/game.ts',
      line: 1,
      column: 15,
    })();
    const Name = update.wrap('Name', 'identifier', identifier, {
      file: '/game.ts',
      line: 2,
      column: 13,
    })();
    update.commit();
    world.spawn(Parent(world.spawn()), Name('Ada'));
    const definitions = Array.from(world.traits, (definition) => definition.meta);
    expect(Parent.meta.name).toBe('Parent');
    expect(Name.meta.name).toBe('Name');
    expect(definitions).toContain(Parent.meta);
    expect(definitions).toContain(Name.meta);
    world.destroy();
  });

  it('keeps names local even when two declarations share a query', () => {
    const update = moduleScope().load();
    const Active = trait();
    const first = update.wrap('first', 'createQuery', createQuery, {
      file: '/game.ts',
      line: 1,
      column: 14,
    })(Active);
    const second = update.wrap('second', 'createQuery', createQuery, {
      file: '/game.ts',
      line: 2,
      column: 15,
    })(Active);
    update.commit();
    expect(first.meta.name).toBe('first');
    expect(second.meta.name).toBe('second');
    expect(Object.isFrozen(first)).toBe(true);
    expect({ ...first }).toEqual(createQuery(Active));
    expect(createQuery(Active).meta).toBeUndefined();
    expect(Active.meta).toBeUndefined();
  });
});

describe('module updates', () => {
  it('announces once per save which declarations it replaced', () => {
    const listeners: (() => void)[] = [];
    const announced: unknown[][] = [];
    vi.stubGlobal('dispatchEvent', (event: CustomEvent) =>
      announced.push([event.type, ...event.detail.definitions])
    );
    const module = (url: string) => {
      const hot = {
        data: {},
        prune() {},
        on: (_: string, listener: () => void) => listeners.push(listener),
      };
      return () => begin(hot, url);
    };
    const save = () => {
      for (const listener of listeners.splice(0)) listener();
    };
    const [loadTraits, loadSystems] = [module('/traits.ts'), module('/systems.ts')];
    function traits(x: number, ...terms: any[]) {
      const update = loadTraits();
      const Position = update.wrap('Position', 'trait', trait)({ x });
      const Velocity = update.wrap('Velocity', 'trait', trait)({ x: 1 });
      const moving = update.wrap('moving', 'createQuery', createQuery)(Position, ...terms);
      update.commit();
      return { Position, Velocity, moving };
    }
    function systems() {
      const update = loadSystems();
      const move = update.wrap('move', 'system', system)(() => {});
      update.commit();
      return move;
    }

    try {
      const { Position, Velocity, moving } = traits(0);
      const move = systems();
      save();
      // Nothing was there to replace on the first load.
      expect(announced).toEqual([]);

      traits(5);
      systems();
      save();
      expect(announced.splice(0)).toEqual([['koota:afterUpdate', Position, move]]);

      traits(5, Velocity);
      save();
      expect(announced.splice(0)).toEqual([['koota:afterUpdate', moving]]);

      // A save that changes no declaration has nothing to announce.
      traits(5, Velocity);
      save();
      expect(announced).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps a scheduled system and destructured commands alive in each world', () => {
    const module = moduleScope();
    const a = createWorld();
    const b = createWorld();
    function load(speed: number) {
      const update = module.load();
      const move = update.wrap(
        'move',
        'system',
        system
      )((world: World, dt: number) => world.id + speed * dt);
      const commands = update.wrap(
        'commands',
        'createActions',
        createActions
      )((world: World) => ({
        jump: () => world.id + speed,
        ...(speed > 1 ? { fly: () => speed } : {}),
      }));
      update.commit();
      return { move, commands };
    }
    const { move, commands } = load(1);
    const { jump } = commands(a);
    const other = commands(b);
    expect(move(a, 2)).toBe(a.id + 2);
    expect(jump()).toBe(a.id + 1);
    const updated = load(3);
    expect(updated.move).toBe(move);
    expect(updated.commands).toBe(commands);
    expect(commands(b)).toBe(other);
    expect(Object.keys(other)).toEqual(['jump', 'fly']);
    expect(other.fly()).toBe(3);
    expect(commands(a).jump).toBe(jump);
    expect(move(a, 2)).toBe(a.id + 6);
    expect(jump()).toBe(a.id + 3);
    expect(other.jump()).toBe(b.id + 3);
    const { fly } = other;
    expect(() => load(1)).toThrow(IncompatibleEdit);
    expect(fly()).toBe(3);
    expect(other.fly).toBe(fly);
    expect(jump()).toBe(a.id + 3);
    expect(move(a, 2)).toBe(a.id + 6);
    load(4);
    expect(fly()).toBe(4);
    a.destroy();
    b.destroy();
  });

  it('gives edited systems fresh callback sites while keeping their views and sibling walks', () => {
    const module = moduleScope();
    const world = createWorld();
    const Position = trait({ x: 0 });
    const entity = world.spawn(Position);
    function load(speed: number) {
      const update = module.load();
      const move = update.wrap(
        'move',
        'system',
        system
      )(function (this: unknown, world: World) {
        expect(this).toBeUndefined();
        return world.query(Position).each((p) => {
          p.x += speed;
        });
      });
      update.commit();
      return move;
    }
    const sibling = system((world) => world.query(Position).each(() => {}));
    const move = load(1);
    const view = move(world);
    const other = sibling(world);
    // Only the generated loop can tell us whether callbacks still share a call site.
    const iterators = (view: unknown) => (view as { binding: ViewBinding }).binding.iterators;
    const unchanged = iterators(other);
    for (const speed of [2, 3]) {
      const previous = iterators(view);
      expect(load(speed)).toBe(move);
      expect(move(world)).toBe(view);
      expect(iterators(view)).not.toBe(previous);
      expect(iterators(sibling(world))).toBe(unchanged);
    }
    expect(entity.get(Position)?.x).toBe(6);
    world.destroy();
  });

  it('refreshes only active worlds and keeps every command if an initializer fails', () => {
    const module = moduleScope();
    const a = createWorld();
    const b = createWorld();
    const initialized: World[] = [];
    function load(speed: number, fail?: World) {
      const update = module.load();
      const commands = update.wrap(
        'commands',
        'createActions',
        createActions
      )((world: World) => {
        initialized.push(world);
        if (world === fail) throw new Error('incomplete edit');
        return { speed: () => speed };
      });
      update.commit();
      return commands;
    }
    const commands = load(1);
    expect(initialized).toEqual([]);
    const first = commands(a);
    const second = commands(b);
    expect(() => load(2, b)).toThrow('incomplete edit');
    expect(first.speed()).toBe(1);
    expect(second.speed()).toBe(1);
    a.reset();
    b.destroy();
    initialized.length = 0;
    load(3);
    expect(initialized).toEqual([]);
    const fresh = commands(a);
    expect(fresh.speed()).toBe(3);
    load(4);
    expect(initialized).toEqual([a, a]);
    expect(fresh.speed()).toBe(4);
    a.destroy();
  });

  it('uses the new initializer when another action first needs it during an edit', () => {
    const module = moduleScope();
    const world = createWorld();
    function load(version: number) {
      const edit = module.load();
      const source = edit.wrap(
        'source',
        'createActions',
        createActions
      )(() => ({
        read: () => version,
      }));
      const consumer = edit.wrap(
        'consumer',
        'createActions',
        createActions
      )((world: World) => {
        if (version === 1) return { run: () => 0 };
        const { read } = source(world);
        return { run: read };
      });
      edit.commit();
      return { source, consumer };
    }
    const { source, consumer } = load(1);
    const { run } = consumer(world);
    load(2);
    expect(run()).toBe(2);
    expect(source(world).read()).toBe(2);
    world.destroy();
  });

  it('resolves later declarations and rolls back their command changes together', () => {
    const module = moduleScope();
    const world = createWorld();
    function load(version: number, fail = false) {
      const edit = module.load();
      const consumer = edit.wrap(
        'consumer',
        'createActions',
        createActions
      )((world: World) => {
        const { read, extra } = source(world);
        const snapshot = read();
        if (fail) throw new Error('incomplete edit');
        return { run: () => [snapshot, version === 1 ? read() : extra()] };
      });
      const source = edit.wrap(
        'source',
        'createActions',
        createActions
      )(() => ({
        read: () => version,
        ...(version > 1 ? { extra: () => version * 10 } : {}),
      }));
      edit.commit();
      return { source, consumer };
    }
    const { source, consumer } = load(1);
    const { run } = consumer(world);
    const commands = source(world);
    const { read } = commands;
    expect(() => load(2, true)).toThrow('incomplete edit');
    expect(commands).not.toHaveProperty('extra');
    expect(commands.read).toBe(read);
    expect(read()).toBe(1);
    expect(run()).toEqual([1, 1]);
    load(2);
    expect(source(world)).toBe(commands);
    expect(read()).toBe(2);
    expect(run()).toEqual([2, 20]);
    world.destroy();
  });

  it('retains independent declarations, machine state, ordered relations and identifiers', () => {
    const module = moduleScope();
    function load() {
      const update = module.load();
      const world = update.wrap('world', 'createWorld', createWorld)();
      const Idle = update.wrap('Idle', 'trait', trait)();
      const Running = update.wrap('Running', 'trait', trait)();
      const Mode = update.wrap(
        'Mode',
        'machine',
        machine
      )({ states: { Idle, Running }, initial: Idle });
      const Parent = update.wrap('Parent', 'relation', relation)({ exclusive: true });
      const Children = update.wrap('Children', 'ordered', ordered)(Parent);
      const Name = update.wrap('Name', 'identifier', identifier)({ scope: Parent });
      update.commit();
      return { world, Idle, Running, Mode, Parent, Children, Name };
    }
    const first = load();
    const parent = first.world.spawn(first.Children);
    const child = first.world.spawn(first.Parent(parent), first.Name('Ada'), first.Mode);
    first.Mode.enter(child, first.Running);
    const next = load();
    expect(next.Idle).not.toBe(next.Running);
    expect(next.world).toBe(first.world);
    expect(next.world.lookup(parent, next.Name('Ada'))).toBe(child);
    expect(next.Mode.current(child)).toBe(next.Running);
    expect(parent.get(next.Children).first).toBe(child);
    next.world.destroy();
  });

  it('refreshes a query without replacing independent tracking readers', () => {
    const module = moduleScope();
    const world = createWorld();
    const A = trait();
    const B = trait();
    world.spawn(A);
    const entered: number[] = [];
    function load(input: typeof A) {
      const update = module.load();
      const Added = update.wrap('Added', 'createAdded', createAdded)();
      const Changed = update.wrap('Changed', 'createChanged', createChanged)();
      const list = update.wrap('list', 'createQuery', createQuery)(input);
      update.listen(world, 'onEnter')(list, (entity: number) => entered.push(entity));
      update.commit();
      return { Added, Changed, list };
    }
    const first = load(A);
    const original = { ...first.list };
    expect(world.query(first.list).length).toBe(1);
    expect(world.query(first.Added(A)).length).toBe(1);
    const next = load(B);
    expect(first.list).toBe(next.list);
    expect({ ...first.list }).toEqual(createQuery(B));
    expect(original).toEqual(createQuery(A));
    expect(world.query(first.list).length).toBe(0);
    expect(world.query(next.Added(A)).length).toBe(0);
    expect(next.Changed).toBe(first.Changed);
    world.spawn(A);
    const matched = world.spawn(B);
    expect(entered).toEqual([matched]);
    world.destroy();
  });

  it('captures the target terms when a relation pair is made', () => {
    const module = moduleScope();
    const A = trait();
    const B = trait();
    const Parent = relation();
    function load(term: typeof A) {
      const edit = module.load();
      const targets = edit.wrap('targets', 'createQuery', createQuery)(term);
      edit.commit();
      return targets;
    }
    const targets = load(A);
    const original = createQuery(Parent(targets));
    const world = createWorld();
    const a = world.spawn(Parent(world.spawn(A)));
    const b = world.spawn(Parent(world.spawn(B)));
    expect(world.query(Parent(targets)).toArray()).toEqual([a]);
    load(B);
    expect(world.query(Parent(targets)).toArray()).toEqual([b]);

    // The original key must still mean A, even in a world that never used it before the edit.
    const other = createWorld();
    const child = other.spawn(Parent(other.spawn(A)));
    expect(other.query(original).toArray()).toEqual([child]);
    expect(other.query(Parent(targets)).length).toBe(0);
    world.destroy();
    other.destroy();
  });

  it('moves a listener in another module only after the query edit succeeds', () => {
    const module = moduleScope();
    const listeners = moduleScope();
    const world = createWorld();
    const A = trait();
    const B = trait();
    const entered: number[] = [];
    function load(term: typeof A, x: number | string) {
      const update = module.load();
      const key = update.wrap('key', 'createQuery', createQuery)(term);
      update.wrap('Point', 'trait', trait)({ x });
      update.commit();
      return key;
    }
    const key = load(A, 0);
    const events = listeners.load();
    events.listen(world, 'onEnter')(key, (e: number) => entered.push(e));
    events.commit();
    expect(() => load(B, 'invalid')).toThrow('incompatible field');
    expect(world.traits.has(B)).toBe(false);
    const first = world.spawn(A);
    world.spawn(B);
    expect(load(B, 0)).toBe(key);
    world.spawn(A);
    const second = world.spawn(B);
    world.reset();
    load(A, 0);
    world.spawn(A);
    listeners.prune();
    world.spawn(A);
    expect(entered).toEqual([first, second]);
    expect(world.query(key).length).toBe(2);
    world.destroy();
  });

  it('keeps settled callbacks shared across subscriptions and edits', () => {
    const module = moduleScope();
    const world = createWorld();
    const Tag = trait();
    const sizes: number[] = [];
    const refresh = world.whenSettled(() => sizes.push(world.query(Tag).length));
    for (let i = 0; i < 2; i++) {
      const update = module.load();
      update.listen(world, 'onAdd')(Tag, refresh);
      update.listen(world, 'onEnter')([Tag], refresh);
      update.commit();
      world.defer(() => {
        world.spawn(Tag);
        world.spawn(Tag);
      });
    }
    expect(sizes).toEqual([2, 4]);
    world.destroy();
  });

  it('only activates subscriptions from a completed module evaluation', () => {
    const module = moduleScope();
    const world = createWorld();
    const Hit = trait();
    const events: number[] = [];
    function load(n: number) {
      const update = module.load();
      update.listen(world, 'onAdd')(Hit, () => events.push(n));
      if (n === 1) throw new Error('incomplete domain');
      update.commit();
    }
    expect(() => load(1)).toThrow('incomplete domain');
    world.spawn(Hit);
    load(2);
    world.spawn(Hit);
    expect(events).toEqual([2]);
    world.destroy();
  });

  it('leaves unused states available when an edit with a new listener fails', () => {
    const module = moduleScope();
    const world = createWorld();
    const Idle = trait();
    const registered: unknown[] = [];
    world.onTraitRegistered((trait) => registered.push(trait));
    const first = module.load();
    first.wrap('Position', 'trait', trait)({ x: 0 });
    first.commit();
    const edit = module.load();
    edit.listen(world, 'onAdd')(Idle, () => {});
    edit.wrap('Position', 'trait', trait)({ x: 'invalid' });
    expect(() => edit.commit()).toThrow('incompatible field');
    expect(registered).toEqual([]);
    expect(world.traits.has(Idle)).toBe(false);
    const Mode = machine({ states: { Idle }, initial: Idle });
    expect(Mode.current(world.spawn(Mode))).toBe(Idle);
    world.destroy();
  });

  it('keeps records and systems intact when a subscription is incomplete', () => {
    const module = moduleScope();
    const world = createWorld();
    function load(valid: boolean) {
      const edit = module.load();
      const Player = edit.wrap('Player', 'trait', trait)(valid ? { x: 0, score: 0 } : { x: 0 });
      const step = edit.wrap('step', 'system', system)(() => (valid ? 1 : 2));
      edit.listen(world, 'onAdd')(valid ? Player : undefined, () => {});
      edit.commit();
      return { Player, step };
    }
    const { Player, step } = load(true);
    const player = world.spawn(Player({ score: 42 }));
    expect(() => load(false)).toThrow(TypeError);
    expect(step(world)).toBe(1);
    expect(player.get(Player).score).toBe(42);
    world.destroy();
  });

  it('requests a fresh world before active actions can register a new machine state', () => {
    const module = moduleScope();
    const world = createWorld();
    const Idle = trait();
    function load(addMachine: boolean) {
      const edit = module.load();
      if (addMachine) edit.wrap('Mode', 'machine', machine)({ states: { Idle }, initial: Idle });
      const commands = edit.wrap(
        'commands',
        'createActions',
        createActions
      )((world: World) => {
        const idle = addMachine ? world.query(Idle) : undefined;
        return { count: () => idle?.length };
      });
      edit.commit();
      return commands;
    }
    const { count } = load(false)(world);
    expect(() => load(true)).toThrow(IncompatibleEdit);
    expect(world.traits.has(Idle)).toBe(false);
    expect(count()).toBeUndefined();
    world.destroy();
  });

  it('keeps state traits available when adding a machine in a rejected edit', () => {
    const module = moduleScope();
    function load(addMachine: boolean, x: number | string, speed = 1) {
      const edit = module.load();
      const Idle = edit.wrap('Idle', 'trait', trait)();
      const Moving = edit.wrap('Moving', 'trait', trait)({ speed });
      const mode =
        addMachine &&
        edit.wrap(
          'Mode',
          'machine',
          machine
        )({
          states: { Idle, Moving },
          initial: Idle,
        });
      edit.wrap('Position', 'trait', trait)({ x });
      edit.commit();
      return { mode, Idle };
    }
    const { Idle } = load(false, 0);
    expect(() => load(true, 'invalid')).toThrow('incompatible field');
    expect(() => load(true, 0, 2)).toThrow('editing their schemas');
    const { mode } = load(true, 0);
    const world = createWorld();
    expect(mode.current(world.spawn(mode))).toBe(Idle);
    world.destroy();
  });

  it('binds cached action views to the edited query in every active world or none', () => {
    const module = moduleScope();
    const a = createWorld();
    const b = createWorld();
    const A = trait();
    const B = trait();
    a.spawn(A);
    b.spawn(B);
    function load(term: typeof A, fail?: World) {
      const edit = module.load();
      const key = edit.wrap('key', 'createQuery', createQuery)(term);
      const actions = edit.wrap(
        'actions',
        'createActions',
        createActions
      )((world: World) => {
        const bodies = world.query(key);
        if (world === fail) throw new Error('incomplete edit');
        return { count: () => bodies.length };
      });
      edit.commit();
      return { key, actions };
    }
    const { key, actions } = load(A);
    const first = actions(a).count;
    const second = actions(b).count;
    expect(() => load(B, b)).toThrow('incomplete edit');
    expect([first(), second(), a.query(key).length]).toEqual([1, 0, 1]);
    expect(load(B).key).toBe(key);
    expect([first(), second(), a.query(key).length]).toEqual([0, 1, 0]);
    a.spawn(B);
    expect(first()).toBe(1);
    a.destroy();
    b.destroy();
  });

  it('rejects edits that would initialize commands against an old trait schema', () => {
    const module = moduleScope();
    const world = createWorld();
    function load(x: number, speed: number) {
      const edit = module.load();
      const Point = edit.wrap('Point', 'trait', trait)({ x });
      const actions = edit.wrap(
        'actions',
        'createActions',
        createActions
      )(() => {
        const point = record(Point);
        return { read: () => [point.x, speed] };
      });
      edit.commit();
      return { Point, actions };
    }
    const { actions, Point } = load(1, 1);
    const { read } = actions(world);
    expect(() => load(2, 2)).toThrow('previous schema');
    expect(record(Point)).toEqual({ x: 1 });
    expect(read()).toEqual([1, 1]);
    load(1, 3);
    expect(read()).toEqual([1, 3]);
    world.destroy();
  });

  it('keeps the rows of owned tables through an edit and gives new ones the edited defaults', () => {
    const module = moduleScope();
    const world = createWorld();
    function load(schema: any) {
      const edit = module.load();
      const Items = edit.wrap('Items', 'trait', trait)([schema]);
      edit.commit();
      return Items as any;
    }
    const Items = load({ tags: () => [], size: f32(1) });
    const first = world.spawn(Items);
    const table = first.get(Items) as any;
    table.resize(1);
    expect(load({ tags: () => [], size: f32(2) })).toBe(Items);
    expect(first.get(Items)).toBe(table);
    table.resize(2);
    expect(Array.from(table.columns.size.subarray(0, 2))).toEqual([1, 2]);
    const second = world.spawn(Items).get(Items) as any;
    second.resize(1);
    expect(second.columns.size[0]).toBe(2);
    expect(() => load({ tags: () => [], width: f32(2) })).toThrow('fields of an owned table');
    world.destroy();
  });

  it('keeps the rows of tables that pairs own', () => {
    const module = moduleScope();
    const world = createWorld();
    function load(cost: number) {
      const edit = module.load();
      const Path = edit.wrap('Path', 'relation', relation)({ store: [{ cost }] });
      edit.commit();
      return Path;
    }
    const Path = load(1);
    const goal = world.spawn();
    const path = world.spawn(Path(goal)).get(Path(goal))!;
    path.resize(1);
    expect(load(2)).toBe(Path);
    path.resize(2);
    expect(path.columns.cost).toEqual([1, 2]);
    world.destroy();
  });

  it('refreshes a relation factory when the values it captures change', () => {
    const module = moduleScope();
    function load(speed: number) {
      const edit = module.load();
      const Follows = edit.wrap('Follows', 'relation', relation)({ store: () => ({ speed }) });
      edit.commit();
      return Follows;
    }
    const world = createWorld();
    const Follows = load(1);
    const pair = Follows(world.spawn());
    const first = world.spawn(pair);
    expect(load(2)).toBe(Follows);
    expect(first.get(pair)).toEqual({ speed: 1 });
    expect(world.spawn(pair).get(pair)).toEqual({ speed: 2 });
    world.destroy();
  });

  it('drops only module subscriptions on replacement and prune', () => {
    const module = moduleScope();
    const world = createWorld();
    const Hit = trait();
    const events: number[] = [];
    world.onAdd(Hit, () => events.push(0));
    const shared = () => events.push(-1);
    function load(n: number) {
      const update = module.load();
      update.listen(world, 'onAdd')(Hit, () => events.push(n));
      update.listen(world, 'onAdd')(Hit, shared);
      update.commit();
    }
    load(1);
    world.spawn(Hit);
    load(2);
    world.spawn(Hit);
    module.prune();
    world.spawn(Hit);
    expect(events).toEqual([0, 1, -1, 0, 2, -1, 0]);
    world.destroy();
  });

  it('names once the other exports that pass an edit on to importers', () => {
    const module = moduleScope();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    function load() {
      const update = module.load();
      update.wrap('move', 'system', system)(() => {});
      update.commit(['limit']);
    }
    load();
    expect(warn).not.toHaveBeenCalled();
    load();
    load();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('/game.ts also exports limit');
    warn.mockRestore();
  });
});

describe('field migration', () => {
  it('keeps storage choices per world and can still move the edited records', () => {
    const module = moduleScope();
    function load(fields: object) {
      const edit = module.load();
      const Heat = edit.wrap('Heat', 'trait', trait)(fields);
      edit.commit();
      return Heat;
    }
    const Heat = load({ value: 0 });
    const Body = trait();
    const worlds = [createWorld(), createWorld(), createIsolatedWorld()];
    const bodies = worlds.map((world, i) => {
      const body = world.spawn(Body, Heat({ value: i + 1 }));
      const other = world.spawn(Body);
      if (i > 0) {
        for (let j = 0; j < 128; j++) {
          world.add(other, Heat);
          world.remove(other, Heat);
        }
      }
      // The bodies share a table only where Heat has moved to sparse storage.
      expect(world.query(Body).tables()).toHaveLength(i === 0 ? 2 : 1);
      return { body, get: world.query(Heat).get };
    });
    load({ value: 0, limit: 10 });
    for (const [i, world] of worlds.entries()) {
      const { body, get } = bodies[i];
      expect(world.query(Body).tables()).toHaveLength(i === 0 ? 2 : 1);
      expect(world.get(body, Heat)).toEqual({ value: i + 1, limit: 10 });
      world.set(body, Heat, { limit: 20 });
      if (i < 2) expect(body.get(Heat).limit).toBe(20);
      expect(get(body).limit).toBe(20);
      expect(world.query(Heat).tables()[0].table.columns).toHaveProperty('limit.0', 20);
      expect(get(body).value).toBe(i + 1);
      world.destroy();
    }
  });

  it.each(['table', 'sparse'] as const)(
    'keeps cached %s lookups on the right row when tuples change',
    (storage) => {
      const module = moduleScope();
      const world = createWorld();
      function load(schema: object) {
        const update = module.load();
        const Position = update.wrap('Position', 'trait', trait, undefined, storage)(schema);
        update.commit();
        return Position;
      }
      const Position = load({ x: 0 });
      const first = world.spawn(Position);
      const second = world.spawn(Position);
      const view = world.query(Position);
      const { get } = view;
      load({ x: 0, xy: f32([0, 0]) });
      second.set(Position, { xy: [2, 3] });
      expect(view.get(second).xy.read()).toEqual([2, 3]);
      get(second).xy.$0 = 7;
      expect(first.get(Position).xy).toEqual([0, 0]);
      expect(second.get(Position).xy).toEqual([7, 3]);
      load({ x: 0 });
      get(second).x = 9;
      expect(second.get(Position)).toEqual({ x: 9 });
      world.destroy();
    }
  );

  for (const storage of ['table', 'sparse'] as const)
    it(`preserves live ${storage} records, queries and membership across worlds`, () => {
      const module = moduleScope();
      function load(schema: object) {
        const update = module.load();
        const Position = update.wrap('Position', 'trait', trait, undefined, storage)(schema);
        update.commit();
        return Position;
      }
      const Position = load({ x: 0, xy: f32([0, 0]), old: 1 });
      const original = record(Position);
      expect(original).toHaveProperty('old');
      const worlds = [createWorld(), createWorld(), createIsolatedWorld()];
      const states = worlds.map((world, i) => {
        world.add(Position({ x: 50 + i }));
        const entity = world.spawn(Position({ x: i, xy: [i, 2] }));
        const view = world.query(Position);
        view.each(() => {});
        view.get(entity);
        if (storage === 'table') view.tables();
        const stop = world.onRemove(Position, () => {
          throw new Error('unexpected removal');
        });
        return { world, view, entity, stop };
      });
      expect(load({ x: 7, xy: f32([1, 1]), y: 42 })).toBe(Position);
      expect(record(Position)).toEqual({ x: 7, xy: [1, 1], y: 42 });
      for (const [i, { world, view, entity, stop }] of states.entries()) {
        expect(world.get(Position)).toEqual({ x: 50 + i, xy: [0, 0], y: 42 });
        expect(world.get(entity, Position)).toEqual({ x: i, xy: [i, 2], y: 42 });
        if (i < 2) expect(entity.get(Position)).toEqual(world.get(entity, Position));
        expect(view.get(entity)).toHaveProperty('y', 42);
        view.each((...args) => {
          args[0].y += 1;
        });
        expect(world.get(entity, Position)).toHaveProperty('y', 43);
        if (storage === 'table') expect((view.tables()[0].table.columns as any).y[0]).toBe(43);
        const next = world.spawn(Position);
        expect(world.get(next, Position)).toEqual({ x: 7, xy: [1, 1], y: 42 });
        const Extra = trait();
        world.add(entity, Extra);
        expect(world.get(entity, Position)).toHaveProperty('y', 43);
        stop();
        world.destroy();
      }
    });

  it('runs new field factories on previously cached multi-trait spawns', () => {
    const module = moduleScope();
    const world = createWorld();
    const Active = trait();
    function load(schema: object) {
      const edit = module.load();
      const Position = edit.wrap('Position', 'trait', trait)(schema);
      edit.commit();
      return Position;
    }
    const Position = load({ x: 0 });
    const first = world.spawn(Position, Active);
    load({ x: 0, point: () => ({ y: 7 }) });
    const next = world.spawn(Position, Active);
    expect(next.get(Position)).toEqual({ x: 0, point: { y: 7 } });
    expect(next.get(Position).point).not.toBe(first.get(Position).point);
    world.destroy();
  });

  it('uses new factory closures on spawn without replacing existing objects', () => {
    const module = moduleScope();
    const world = createWorld();
    function load(color: string) {
      const update = module.load();
      const Material = update.wrap('Material', 'trait', trait)(() => ({ color }));
      const Style = update.wrap('Style', 'trait', trait)({ fill: () => ({ color }) });
      update.commit();
      return { Material, Style };
    }
    const { Material, Style } = load('red');
    const first = world.spawn(Material, Style);
    const original = first.get(Material);
    const fill = first.get(Style).fill;
    const next = load('blue');
    expect(next.Material).toBe(Material);
    expect(next.Style).toBe(Style);
    expect(first.get(Material)).toBe(original);
    expect(first.get(Style).fill).toBe(fill);
    expect(original).toEqual({ color: 'red' });
    expect(fill).toEqual({ color: 'red' });
    const second = world.spawn(Material, Style);
    expect(second.get(Material)).toEqual({ color: 'blue' });
    expect(second.get(Style).fill).toEqual({ color: 'blue' });
    world.destroy();
  });

  it('keeps old values and code after a rejected edit, then accepts a correction', () => {
    const module = moduleScope();
    const world = createWorld();
    function load(speed: number, schema: object) {
      const update = module.load();
      const step = update.wrap('step', 'system', system)(() => speed);
      const data = update.wrap('data', 'trait', trait)(schema);
      update.commit();
      return { step, data };
    }
    const { step, data } = load(1, { x: 1 });
    const entity = world.spawn(data);
    expect(() => load(2, { x: 1, y: required() })).toThrow('needs a default');
    expect(() => load(2, { x: 'oops' })).toThrow('incompatible field');
    expect(() =>
      load(2, {
        x: 1,
        y: () => {
          throw new Error('bad default');
        },
      })
    ).toThrow('bad default');
    expect(step(world)).toBe(1);
    expect(entity.get(data)).toEqual({ x: 1 });
    load(3, { x: 5 });
    expect(step(world)).toBe(3);
    expect(entity.get(data)).toEqual({ x: 1 });
    expect(world.spawn(data).get(data)).toEqual({ x: 5 });
    world.destroy();
  });
});

describe('optimized reads', () => {
  it('reads the fields a hot edit gave a trait', () => {
    const module = moduleScope();
    const load = (schema: Record<string, number>) => {
      const update = module.load();
      const Position = update.wrap('Position', 'trait', trait)(schema);
      update.commit();
      return Position;
    };
    const Position = load({ x: 1 });
    const world = createWorld();
    const entity = world.spawn(Position);
    // What the plugin puts in place of entity.get(Position), made before the edit.
    const read = $compiler.createEntityReader(Position, (e: Entity) => e.get(Position), false, true);
    expect(read(entity)).toEqual({ x: 1 });
    load({ x: 1, y: 2 });
    expect(read(entity)).toEqual({ x: 1, y: 2 });
    world.destroy();
  });

  it('spawns the fields a hot edit gave a trait', () => {
    const module = moduleScope();
    const load = (schema: Record<string, number>) => {
      const update = module.load();
      const Position = update.wrap('Position', 'trait', trait)(schema);
      update.commit();
      return Position;
    };
    const Position = load({ x: 1 });
    const world = createWorld();
    // What the plugin puts in place of world.spawn(Position({ x })), made before the edit.
    const spawn = $compiler.createSpawner([Position, 'x']);
    for (let x = 0; x < 3; x++) expect(spawn(world, x).get(Position)).toEqual({ x });
    load({ x: 1, y: 2 });
    for (let x = 0; x < 3; x++) expect(spawn(world, x).get(Position)).toEqual({ x, y: 2 });
    world.destroy();
  });
});
