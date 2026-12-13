import { describe, expect, it } from 'vitest';
import { createWorld, f32, Not, relation, trait, type Entity } from '../../src';
import { members } from '../utils/members';

describe('query add and remove', () => {
  it('reads a configured proxy once per match with or without listeners', () => {
    const Active = trait();
    const Value = trait({ x: 0 });
    for (const heard of [false, true]) {
      const world = createWorld();
      const entities = [world.spawn(Active), world.spawn(Active)];
      if (heard) world.onAdd(Value, () => {});
      let reads = 0;
      const overrides = new Proxy(
        { x: 1 },
        {
          get: (object, key) => (key === 'x' ? 6 + ++reads : Reflect.get(object, key)),
        }
      );
      world.query(Active).add(Value(overrides));
      expect(entities.map((entity) => entity.get(Value)?.x)).toEqual([7, 8]);
      expect(reads).toBe(2);
      world.destroy();
    }
  });

  it('adds a trait to every match and keeps the values they already hold', () => {
    const world = createWorld();
    const Position = trait({ x: 0, y: 0 });
    const Velocity = trait({ x: f32(0), y: f32(0) });
    const Sprite = trait({ size: 1, tint: [1, 1, 1] });
    const IsStatic = trait();
    const moving = Array.from({ length: 40 }, (_, i) =>
      world.spawn(Position({ x: i, y: -i }), Velocity({ x: i * 2, y: 0 }))
    );
    const still = Array.from({ length: 10 }, (_, i) => world.spawn(Position({ x: 100 + i })));
    const other = world.spawn(Velocity);
    still[0].add(Sprite({ size: 9 }));
    still[1].add(IsStatic);

    world.query(Position).add(Sprite);

    expect(members(world.query(Sprite))).toEqual(members([...moving, ...still]));
    expect(members(world.query(Position, Not(Sprite)))).toEqual([]);
    expect(other.has(Sprite)).toBe(false);
    expect(moving[7].get(Position)).toEqual({ x: 7, y: -7 });
    expect(moving[7].get(Velocity)).toEqual({ x: 14, y: 0 });
    expect(moving[7].get(Sprite)).toEqual({ size: 1, tint: [1, 1, 1] });
    expect(still[0].get(Sprite)!.size).toBe(9);
    expect(still[1].has(IsStatic)).toBe(true);
    expect(still[3].get(Position)).toEqual({ x: 103, y: 0 });
    world.destroy();
  });

  it('gives each entity the value passed with a trait', () => {
    const world = createWorld();
    const Body = trait();
    const Health = trait({ current: 0, max: 0 });
    const IsTagged = trait();
    const bodies = Array.from({ length: 12 }, () => world.spawn(Body));

    world.query(Body).add(Health({ current: 5, max: 20 }), IsTagged);
    bodies[0].set(Health, { current: 1 });

    expect(bodies[0].get(Health)).toEqual({ current: 1, max: 20 });
    expect(bodies[11].get(Health)).toEqual({ current: 5, max: 20 });
    expect(world.query(Body, Health, IsTagged)).toHaveLength(12);
    world.destroy();
  });

  it('initializes fields before moving each row and continues past a failed initialization', () => {
    const world = createWorld();
    const Unit = trait();
    const Health = trait({ current: 0 });
    const Ready = trait();
    const units = [world.spawn(Unit), world.spawn(Unit), world.spawn(Unit)];
    // Leave a vacated row with a previous value in the destination table.
    world.spawn(Unit, Health({ current: 99 }), Ready).destroy();
    let reads = 0;
    const config = Health({
      get current() {
        const unit = units[reads++];
        expect(unit.has(Health)).toBe(false);
        expect(unit.has(Ready)).toBe(false);
        if (reads === 2) throw new Error('missing health');
        return reads;
      },
    });

    expect(() => world.query(Unit).add(Ready, config)).toThrow('missing health');

    expect(reads).toBe(3);
    expect(units.map((unit) => unit.get(Health)?.current)).toEqual([1, undefined, 3]);
    expect(world.query(Unit, Not(Ready)).toArray()).toEqual([units[1]]);
    world.destroy();
  });

  it('removes traits from every match and leaves the rest of each entity alone', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const Burning = trait({ heat: 0 });
    const Wet = trait();
    const soaked = Array.from({ length: 20 }, (_, i) =>
      world.spawn(Position({ x: i }), Burning({ heat: i }), Wet)
    );
    const dry = Array.from({ length: 5 }, (_, i) => world.spawn(Position, Burning({ heat: 50 + i })));

    world.query(Wet).remove(Burning, Wet);

    expect(world.query(Wet)).toHaveLength(0);
    expect(members(world.query(Burning))).toEqual(members(dry));
    expect(members(world.query(Position, Not(Burning)))).toEqual(members(soaked));
    expect(soaked[13].get(Position)).toEqual({ x: 13 });
    expect(dry[2].get(Burning)).toEqual({ heat: 52 });
    world.destroy();
  });

  it('runs the hooks of each entity and waits for an open defer scope', () => {
    const world = createWorld();
    const Unit = trait();
    const Selected = trait({ at: 0 });
    const units = [world.spawn(Unit), world.spawn(Unit), world.spawn(Unit)];
    const added: Entity[] = [];
    const removed: Entity[] = [];
    world.onAdd(Selected, (entity) => added.push(entity));
    world.onRemove(Selected, (entity) => removed.push(entity));

    world.defer(() => {
      world.query(Unit).add(Selected({ at: 3 }));
      expect(added).toEqual([]);
      expect(units[0].has(Selected)).toBe(false);
    });

    expect(members(added)).toEqual(members(units));
    expect(units[2].get(Selected)).toEqual({ at: 3 });

    world.query(Selected).remove(Selected);

    expect(members(removed)).toEqual(members(units));
    expect(world.query(Selected)).toHaveLength(0);
    world.destroy();
  });

  it('resolves each bulk edit after earlier commands and before later ones in a walk', () => {
    const world = createWorld();
    const Unit = trait();
    const Selected = trait();
    const first = world.spawn(Unit);
    const units = world.query(Unit);
    let early!: Entity;
    let late!: Entity;

    units.forEach(() => {
      first.remove(Unit);
      early = world.spawn(Unit);
      units.add(Selected);
      world.query(Selected).remove(Unit);
      late = world.spawn(Unit);
      expect(units.toArray()).toEqual([first]);
    });

    expect(units.toArray()).toEqual([late]);
    expect(world.query(Selected).toArray()).toEqual([early]);
    world.destroy();
  });

  it('resolves ordered changes after a spawn even while walking the same order', () => {
    const world = createWorld();
    const Rank = trait({ value: 0 });
    const Selected = trait();
    const second = world.spawn(Rank({ value: 2 }));
    const ordered = world.query(Rank).sortBy(Rank, (rank) => rank.value);
    const events: Entity[] = [];
    world.onAdd(Selected, (entity) => events.push(entity));
    let first!: Entity;

    ordered.forEach(() => {
      first = world.spawn(Rank({ value: 1 }));
      ordered.add(Selected);
      expect(ordered.toArray()).toEqual([second]);
    });

    expect(events).toEqual([first, second]);
    world.destroy();
  });

  it('honors hooks installed during registration and defers their structural edits', () => {
    const world = createWorld();
    const Unit = trait();
    const A = trait();
    const B = trait();
    const first = world.spawn(Unit);
    const second = world.spawn(Unit);
    const added: Entity[] = [];
    let extra!: Entity;
    world.onTraitRegistered((trait) => {
      if (trait !== B) return;
      world.onAdd(A, (entity) => added.push(entity));
      extra = world.spawn(Unit);
      expect(extra.isAlive()).toBe(false);
    });

    world.query(Unit).add(A, B);

    expect(added).toEqual([first, second]);
    expect(world.query(Unit, Not(A)).toArray()).toEqual([extra]);
    world.destroy();
  });

  it('adds and removes a relation pair for every match', () => {
    const world = createWorld();
    const Unit = trait();
    const MemberOf = relation();
    const squad = world.spawn();
    const units = Array.from({ length: 6 }, () => world.spawn(Unit));

    world.query(Unit).add(MemberOf(squad));

    expect(members(world.query(MemberOf(squad)))).toEqual(members(units));

    world.query(Unit).remove(MemberOf(squad));

    expect(world.query(MemberOf(squad))).toHaveLength(0);
    expect(world.query(Unit)).toHaveLength(6);
    world.destroy();
  });

  it('changes every match through an ordered view, in its order where a hook can tell', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const Sprite = trait({ size: 1 });
    const IsSelected = trait();
    const byX = (position: Readonly<{ x: number }>) => position.x;
    const entities = [3, 1, 2].map((x) => world.spawn(Position({ x })));
    const ordered = world.query(Position).sortBy(Position, byX);

    ordered.add(Sprite({ size: 4 }));
    expect(entities.map((entity) => entity.get(Sprite)!.size)).toEqual([4, 4, 4]);

    const seen: number[] = [];
    world.onAdd(IsSelected, (entity) => seen.push(entity.get(Position)!.x));
    ordered.add(IsSelected);
    expect(seen).toEqual([1, 2, 3]);

    ordered.remove(Sprite, IsSelected);
    expect(members(world.query(Sprite))).toEqual([]);
    expect(members(world.query(IsSelected))).toEqual([]);
    expect(ordered.sortBy(Position, byX)).toBe(ordered);
    expect(ordered.length).toBe(3);
    world.destroy();
  });
});
