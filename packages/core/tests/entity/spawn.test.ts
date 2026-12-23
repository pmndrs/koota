import { beforeEach, describe, expect, it } from 'vitest';
import { createWorld, identifier, machine, relation, trait } from '../../src';
import { members } from '../utils/members';

const Position = trait({ x: 0 });
const Tag = trait();
const ChildOf = relation({ exclusive: true });
const Name = identifier({ scope: ChildOf });

describe('Spawn', () => {
  const world = createWorld();

  beforeEach(() => {
    world.reset();
  });

  it('gives an entity its traits, parent, name and state wherever each is named', () => {
    const Idle = trait();
    const Moving = trait({ speed: 1 });
    const Motion = machine({ states: { Idle, Moving }, initial: Idle });
    const parent = world.spawn();
    const spawns = [
      () => world.spawn(Position({ x: 1 }), ChildOf(parent), Name('a'), Motion, Tag),
      () => world.spawn(Name('b'), Motion, Moving({ speed: 3 }), Position({ x: 2 }), ChildOf(parent)),
    ];

    // The second round finds both lists known.
    for (let round = 0; round < 2; round++) {
      const [a, b] = spawns.map((spawn) => spawn());
      expect([a.get(Position), b.get(Position)]).toEqual([{ x: 1 }, { x: 2 }]);
      expect([a.has(Tag), b.has(Tag)]).toEqual([true, false]);
      expect([a.has(Idle), b.has(Idle)]).toEqual([true, false]);
      expect(b.get(Moving)).toEqual({ speed: 3 });
      expect(members(world.query(ChildOf(parent)))).toEqual(members([a, b]));
      expect(world.lookup(parent, Name('a'))).toBe(a);
      expect(world.lookup(parent, Name('b'))).toBe(b);
      a.destroy();
      b.destroy();
    }
  });

  it('keeps every target of a repeated relation and the last of an exclusive one', () => {
    const Likes = relation({ store: { amount: 0 } });
    const [a, b] = [world.spawn(), world.spawn()];
    const entity = world.spawn(
      Likes(a, { amount: 1 }),
      ChildOf(a),
      Position,
      Likes(b, { amount: 2 }),
      ChildOf(b),
      Likes(a, { amount: 3 })
    );

    expect(entity.targetsFor(Likes)).toEqual([a, b]);
    expect(entity.get(Likes(a))).toEqual({ amount: 1 });
    expect(entity.get(Likes(b))).toEqual({ amount: 2 });
    expect(entity.targetsFor(ChildOf)).toEqual([b]);
  });

  it('leaves nothing behind when a part of the spawn fails', () => {
    let fails = true;
    const value = () => {
      if (fails) throw new Error('No value');
      return 1;
    };
    const Health = trait({ value });
    const Owes = relation({ store: { value } });
    const parent = world.spawn();
    const other = world.spawn();
    const dead = world.spawn();
    dead.destroy();
    const taken = world.spawn(ChildOf(parent), Name('taken'));

    const pairs = () => [ChildOf(parent), Name('free')] as const;
    expect(() => world.spawn(...pairs(), Health)).toThrow('No value');
    expect(() => world.spawn(Position, ...pairs(), Owes(other))).toThrow('No value');
    expect(() => world.spawn(Position, ...pairs(), Owes(dead))).toThrow('ENTITY_ALIVE');
    expect(() => world.spawn(Position, ChildOf(parent), Name('taken'))).toThrow('IDENTIFIER_TAKEN');

    expect(members(world.query(ChildOf(parent)))).toEqual([taken]);
    expect(world.query(Position).length).toBe(0);
    expect(world.query(Owes('*')).length).toBe(0);
    expect(world.lookup(parent, Name('free'))).toBeUndefined();

    fails = false;
    const entity = world.spawn(Health, ...pairs(), Owes(other));
    expect(entity.get(Owes(other))).toEqual({ value: 1 });
    expect(world.lookup(parent, Name('free'))).toBe(entity);
  });

  it('refuses a key that one of its own default values gave to another entity', () => {
    const Id = identifier();
    const findOrCreate = () => world.lookup(Id('shared')) ?? world.spawn(Id('shared'));
    const holder = { entity: findOrCreate };
    const Plain = trait(holder);
    const Hidden = trait(holder).setStorage('sparse');
    const State = trait(holder);
    const Status = machine({ states: { State, Other: trait() }, initial: State });
    const Owns = relation({ store: holder });
    const target = world.spawn();

    for (const config of [Plain, Hidden, Status, Owns(target)]) {
      expect(() => world.spawn(Position, Id('shared'), config)).toThrow('IDENTIFIER_TAKEN');
      const owner = world.lookup(Id('shared'))!;
      expect(owner.has(Id)).toBe(true);
      expect(world.query(Position).length).toBe(0);
      owner.destroy();
    }
  });

  it('tells subscribers of traits and pairs in the order they are named', () => {
    const heard: string[] = [];
    const parent = world.spawn();
    world.onAdd(Position, () => heard.push('position'));
    world.onAdd(Tag, () => heard.push('tag'));
    world.onAdd(ChildOf, (entity) => heard.push(`child ${entity.has(Tag)}`));

    world.spawn(Position, ChildOf(parent), Tag);
    world.spawn(ChildOf(parent), Tag, Position);
    expect(heard).toEqual(['position', 'child true', 'tag', 'child true', 'tag', 'position']);
  });
});
