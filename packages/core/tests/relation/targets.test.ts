import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  createQuery,
  createWorld,
  Not,
  Or,
  ordered,
  relation,
  Self,
  trait,
  type Entity,
} from '../../src';

describe('relation targets in each', () => {
  it('passes exclusive wildcard and query targets in parameter order', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const IsMap = trait();
    const IsSource = trait();
    const LayerOf = relation({ exclusive: true });
    const Draws = relation<{ opacity: number }>({ exclusive: true, store: { opacity: 1 } });
    const map = world.spawn(IsMap);
    const source = world.spawn(IsSource);
    const layer = world.spawn(Position, LayerOf(map), Draws(source));
    const changed = vi.fn();
    world.onChange(Position, changed);

    const query = world.query(LayerOf('*'), Position, Draws(createQuery(IsSource)), Self);
    query.each((parent, position, target, entity) => {
      expectTypeOf(parent).toEqualTypeOf<Entity>();
      expectTypeOf(target).toEqualTypeOf<Entity>();
      expectTypeOf(entity).toEqualTypeOf<Entity>();
      expect([parent, target, entity]).toEqual([map, source, layer]);
      position.x++;
    });
    expect(layer.get(Position)).toEqual({ x: 1 });
    expect(changed).toHaveBeenCalledExactlyOnceWith(layer);

    world.query(LayerOf(IsMap), Draws(IsSource), Self).each((parent, target, entity) => {
      expect([parent, target, entity]).toEqual([map, source, layer]);
    });
    expect(layer.get(Draws(source))).toEqual({ opacity: 1 });
    world.destroy();
  });

  it('passes -1 for an entity without the selected exclusive pair', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const ChildOf = relation({ exclusive: true });
    const parent = world.spawn();
    const child = world.spawn(Position, ChildOf(parent));
    const loose = Array.from({ length: 2000 }, () => world.spawn(Position));

    const targets = new Map<Entity, Entity>();
    world
      .query(Position)
      .select(ChildOf('*'), Self)
      .each((target, entity) => targets.set(entity, target));
    expect(targets.get(child)).toBe(parent);
    expect(loose.every((entity) => targets.get(entity) === -1)).toBe(true);
    world.destroy();
  });

  it('keeps target arrays unchanged through structural commands and nested walks', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const Contains = relation<{ amount: number }>({ store: { amount: 0 } });
    const Likes = relation();
    const gold = world.spawn();
    const silver = world.spawn();
    const copper = world.spawn();
    const inventory = world.spawn(
      Position,
      Contains(gold, { amount: 2 }),
      Contains(silver),
      Likes(gold)
    );
    const pouch = world.spawn(Position, Contains(copper), Likes(gold));
    const query = world.query(Position, Contains('*'), Likes('*'), Self);
    const saved = inventory.targetsFor(Contains);
    const changed = vi.fn();
    world.onChange(Position, changed);
    const visited: Entity[] = [];
    let first: readonly Entity[] | undefined;

    query.each((position, targets, likedTargets, entity) => {
      expectTypeOf(targets).toEqualTypeOf<readonly Entity[]>();
      expect(likedTargets).toEqual([gold]);
      visited.push(entity);
      position.x++;
      if (entity === inventory) {
        first = targets;
        for (const target of targets) {
          if (target === silver) target.destroy();
          else entity.remove(Contains(target));
        }
        expect(entity.targetsFor(Contains)).toEqual([gold, silver]);
        expect(silver.isAlive()).toBe(true);
        entity.add(Contains(copper));
        const nested: Entity[] = [];
        query.each((_position, innerTargets, innerLiked, innerEntity) => {
          expect(innerTargets).toEqual(innerEntity === inventory ? [gold, silver] : [copper]);
          expect(innerLiked).toEqual([gold]);
          nested.push(innerEntity);
        });
        expect(nested).toEqual([inventory, pouch]);
        expect(targets).toEqual([gold, silver]);
        expect(likedTargets).toEqual([gold]);
      } else {
        expect(targets).toEqual([copper]);
        // The changes the first row queued wait for the walk, so its list still holds.
        expect(first).toEqual([gold, silver]);
      }
    });
    expect(visited).toEqual([inventory, pouch]);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(saved).toEqual([gold, silver]);
    expect(silver.isAlive()).toBe(false);
    expect(inventory.targetsFor(Contains)).toEqual([copper]);
    expect(inventory.get(Contains(copper))).toEqual({ amount: 0 });
    query.each((_position, targets) => {
      expect(targets).toEqual([copper]);
    });
    world.destroy();
  });

  it('keeps projections ordered across cached queries, selections and nested walks', () => {
    const world = createWorld();
    const Position = trait({ x: 1 });
    const Name = trait(() => ({ value: 'layer' }));
    const Parent = relation({ exclusive: true });
    const Contains = relation();
    const target = world.spawn();
    const entity = world.spawn(Position, Name, Parent(target), Contains(target));
    const query = world.query(Position, Parent('*'), Name, Contains('*'), Self);

    query.each((position, parent, name, contents, current) => {
      expect([position.x, parent, name.value, contents, current]).toEqual([
        1,
        target,
        'layer',
        [target],
        entity,
      ]);
      query.select(Name, Contains('*'), Parent('*'), Self).each((name, contents, parent, current) => {
        expect([name.value, contents, parent, current]).toEqual(['layer', [target], target, entity]);
      });
      query.select(Position, Self).each((position, current) => {
        expect([position.x, current]).toEqual([1, entity]);
      });
    });
    // A cached query with the same terms in another order projects in its own order.
    const reverse = createQuery(Contains('*'), Name, Parent('*'), Position, Self);
    expect(createQuery(Contains('*'), Name, Parent('*'), Position, Self)).toBe(reverse);
    expect(createQuery(Position, Parent(target))).toBe(createQuery(Position, Parent(target)));
    world.query(reverse).each((contents, name, parent, position, current) => {
      expect([contents, name.value, parent, position.x, current]).toEqual([
        [target],
        'layer',
        target,
        1,
        entity,
      ]);
    });
    query.each((_position, parent, _name, contents) => {
      expect([parent, contents]).toEqual([target, [target]]);
    });
    // Or branches project in the order they are written.
    world.query(createQuery(Or(Position, Name), Parent('*'))).each((position, name, parent) => {
      expect([position.x, name.value, parent]).toEqual([1, 'layer', target]);
    });
    world.query(createQuery(Or(Name, Position), Parent('*'))).each((name, position, parent) => {
      expect([name.value, position.x, parent]).toEqual(['layer', 1, target]);
    });
    world.destroy();
  });

  it('projects matching targets, leaving concrete targets and modifier pairs out', () => {
    const world = createWorld();
    const Active = trait();
    const Missing = trait();
    const Parent = relation({ exclusive: true });
    const Contains = relation();
    const target = world.spawn(Active);
    const idle = world.spawn();
    const entity = world.spawn(Parent(target), Contains(target), Contains(idle));
    const query = createQuery(
      Parent(target),
      Contains(Active),
      Contains(idle),
      Or(Parent('*'), Missing),
      Not(Parent(Missing)),
      Self
    );
    const seen: unknown[][] = [];
    world.query(query).each((active, current) => {
      expectTypeOf(active).toEqualTypeOf<readonly Entity[]>();
      expectTypeOf(current).toEqualTypeOf<Entity>();
      seen.push([active.slice(), current]);
    });
    expect(seen).toEqual([[[target], entity]]);

    // The filtered array follows the target query as targets enter and leave it.
    const other = world.spawn(Active);
    entity.add(Contains(other));
    target.remove(Active);
    seen.length = 0;
    world.query(query).each((active) => seen.push(active.slice()));
    expect(seen).toEqual([[other]]);
    expect(entity.targetsFor(Contains)).toEqual([target, idle, other]);
    world.destroy();
  });

  it('projects targets in sorted and ordered relation selections', () => {
    const world = createWorld();
    const Position = trait({ x: 1 });
    const Parent = relation({ exclusive: true });
    const Children = ordered(Parent);
    const parent = world.spawn(Children);
    const child = world.spawn(Position, Parent(parent));
    for (const view of [
      world.query(Position, Parent('*'), Self).sort((a, b) => a - b),
      parent.get(Children)!.select(Position, Parent('*'), Self),
    ]) {
      const seen: [number, Entity, Entity][] = [];
      view.each((position, target, entity) => {
        seen.push([position.x, target, entity]);
      });
      expect(seen).toEqual([[1, parent, child]]);
    }
    world.destroy();
  });

  it('isolates cached and concrete lookup projections across worlds and later additions', () => {
    const Parent = relation({ exclusive: true });
    const Contains = relation();
    const query = createQuery(Parent('*'), Self);
    const worlds = [createWorld(), createWorld()];
    const entries = worlds.map((world) => {
      const view = world.query(query);
      const parent = world.spawn();
      const item = world.spawn();
      const child = world.spawn(Parent(parent), Contains(item));
      return { world, view, parent, item, child };
    });
    for (let i = 0; i < 2; i++) {
      for (const { world, view, parent, item, child } of entries) {
        const seen: Entity[][] = [];
        view.each((target, entity) => {
          seen.push([target, entity]);
        });
        world
          .query(Parent(parent))
          .select(Contains('*'), Self)
          .each((targets, entity) => {
            seen.push([...targets, entity]);
          });
        expect(seen).toEqual([
          [parent, child],
          [item, child],
        ]);
      }
    }
    for (const world of worlds) world.destroy();
  });

  it('preserves rows and their targets until the walk ends', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const ChildOf = relation({ exclusive: true });
    const Contains = relation();
    const parentA = world.spawn();
    const parentB = world.spawn();
    const first = world.spawn(Position, ChildOf(parentA), Contains(parentA));
    const unparented = world.spawn(Position, ChildOf(parentB), Contains(parentB));
    const orphaned = world.spawn(Position, ChildOf(parentB), Contains(parentB));
    const stripped = world.spawn(Position, ChildOf(parentA), Contains(parentA));
    const readded = world.spawn(Position, ChildOf(parentA), Contains(parentA));
    const last = world.spawn(Position, ChildOf(parentA), Contains(parentA));
    const query = world.query(Position, ChildOf('*'), Contains('*'), Self);
    const visited: [Entity, Entity, readonly Entity[]][] = [];

    query.each((_position, parent, contents, entity) => {
      visited.push([entity, parent, contents.slice()]);
      if (entity !== first) return;
      // Later rows keep their pair, parent and trait until this walk finishes.
      unparented.remove(ChildOf(parentB));
      parentB.destroy();
      stripped.remove(Position);
      readded.remove(ChildOf(parentA));
      readded.add(ChildOf(parentA));
    });

    expect(visited).toEqual([
      [first, parentA, [parentA]],
      [unparented, parentB, [parentB]],
      [orphaned, parentB, [parentB]],
      [stripped, parentA, [parentA]],
      [readded, parentA, [parentA]],
      [last, parentA, [parentA]],
    ]);
    // Re-adding the pair moves the entity to the end of the query.
    expect(world.query(Position, ChildOf('*'), Contains('*')).toArray()).toEqual([
      first,
      last,
      readded,
    ]);
    expect(orphaned.has(ChildOf(parentB))).toBe(false);

    // A sorted view holds the same defer scope while walking its own sequence.
    const sortedVisited: Entity[] = [];
    world
      .query(Position, ChildOf('*'), Self)
      .sort((a, b) => a - b, [Position])
      .each((_position, parent, entity) => {
        expect(parent).toBe(parentA);
        sortedVisited.push(entity);
        for (const other of [first, last, readded]) {
          if (other !== entity) other.remove(ChildOf(parentA));
        }
      });
    // The view sorts by handle, and a recycled id can sort anywhere.
    expect(sortedVisited).toEqual([first, readded, last].sort((a, b) => a - b));
    world.destroy();
  });
});
