import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAdded,
  createChanged,
  createQuery,
  createWorld,
  Not,
  Or,
  record,
  relation,
  required,
  Self,
  trait,
  type Entity,
} from '../../src';
import { members } from '../utils/members';

describe('Relation', () => {
  const world = createWorld();

  beforeEach(() => {
    world.reset();
  });

  it('should create a unique relations per target by default', () => {
    const Targeting = relation();
    const Attacking = relation();

    const player = world.spawn();
    const guard = world.spawn();
    const goblin = world.spawn(Targeting(player), Attacking(guard), Targeting(guard));

    let targets = goblin.targetsFor(Targeting);
    expect(targets.length).toBe(2);
    expect(targets).toContain(player);
    expect(targets).toContain(guard);

    targets = goblin.targetsFor(Attacking);
    expect(targets.length).toBe(1);
    expect(targets).toContain(guard);
  });

  it('should maintain exclusive relations', () => {
    const Targeting = relation({ exclusive: true });

    const player = world.spawn();
    const guard = world.spawn();
    const goblin = world.spawn(Targeting(player));

    let target = goblin.targetFor(Targeting);

    expect(target).toBe(player);
    expect(goblin.has(Targeting(player))).toBe(true);

    goblin.add(Targeting(guard));
    target = goblin.targetFor(Targeting);

    expect(target).toBe(guard);
    expect(goblin.has(Targeting(player))).toBe(false);
    expect(goblin.has(Targeting(guard))).toBe(true);

    goblin.add(Targeting(player));
    target = goblin.targetFor(Targeting);

    expect(target).toBe(player);
    expect(goblin.has(Targeting(player))).toBe(true);
    expect(goblin.has(Targeting(guard))).toBe(false);

    // Remove the target and check if the target is removed
    goblin.remove(Targeting(player));
    target = goblin.targetFor(Targeting);

    expect(target).toBe(undefined);
  });

  it.each(['reset', 'destroy'] as const)(
    'keeps relation targets local across world %s',
    (operation) => {
      const Parent = relation({ exclusive: true });
      const parent = world.spawn();
      const child = world.spawn(Parent(parent));

      const old = createWorld();
      const formerChild = old.spawn();
      const formerParent = old.spawn();
      formerChild.add(Parent(formerParent));
      formerChild.destroy();
      old[operation]();

      const next = operation === 'reset' ? old : createWorld();
      const fresh = next.spawn();
      expect(fresh.targetFor(Parent)).toBeUndefined();
      expect(fresh.has(Parent('*'))).toBe(false);
      expect(child.targetFor(Parent)).toBe(parent);
      expect(child.has(Parent(parent))).toBe(true);
      next.destroy();
    }
  );

  it('exclusive relations should allow targeting entity 0', () => {
    const Targeting = relation({ exclusive: true });
    const worldEntity = world.entities[0]!;
    const goblin = world.spawn(Targeting(worldEntity));

    expect(goblin.targetFor(Targeting)).toBe(worldEntity);
    expect(goblin.has(Targeting(worldEntity))).toBe(true);

    goblin.remove(Targeting(worldEntity));
    expect(goblin.targetFor(Targeting)).toBe(undefined);
  });

  it('should destroy orphaned sources when autoDestroy is orphan', () => {
    const ChildOf = relation({ autoDestroy: 'orphan' });

    const parent = world.spawn();
    const child = world.spawn(ChildOf(parent));

    const childChildA = world.spawn(ChildOf(child));
    const childChildB = world.spawn(ChildOf(child));
    const childChildC = world.spawn(ChildOf(childChildB));

    expect(world.has(parent)).toBe(true);
    expect(world.has(child)).toBe(true);
    expect(world.has(childChildA)).toBe(true);
    expect(world.has(childChildB)).toBe(true);
    expect(world.has(childChildC)).toBe(true);

    parent.destroy();

    expect(world.has(parent)).toBe(false);
    expect(world.has(child)).toBe(false);
    expect(world.has(childChildA)).toBe(false);
    expect(world.has(childChildB)).toBe(false);
    expect(world.has(childChildC)).toBe(false);
  });

  it('destroys only the children still attached when a parent is destroyed', () => {
    const ChildOf = relation({ autoDestroy: 'orphan' });
    const parent = world.spawn();
    const pair = ChildOf(parent);
    const children = Array.from({ length: 300 }, () => world.spawn(pair));
    const detached = children.filter((_, index) => index % 4 === 1);
    const attached = children.filter((_, index) => index % 4 === 3);

    for (let index = 0; index < children.length; index += 2) children[index].destroy();
    for (const child of detached) child.remove(pair);
    attached.push(world.spawn(pair));
    const matches = world.query(pair).toArray();
    expect(matches).toHaveLength(attached.length);
    expect(matches).toEqual(expect.arrayContaining(attached));

    parent.destroy();
    expect(attached.every((child) => !child.isAlive())).toBe(true);
    expect(detached.every((child) => child.isAlive())).toBe(true);
  });

  it('destroys a source before its target, so remove hooks read a live target', () => {
    const Health = trait({ value: 0 });
    const ChildOf = relation({ autoDestroy: 'orphan' });
    const Owns = relation({ autoDestroy: 'target' });
    const root = world.spawn(Health({ value: 7 }));
    const older = world.spawn(ChildOf(root));
    const newer = world.spawn(ChildOf(root));
    const grandchild = world.spawn(ChildOf(older));
    const item = world.spawn();
    root.add(Owns(item));
    const destroyed: number[] = [];
    const parentHealth: (number | undefined)[] = [];
    world.onEntityDestroy((entity) => destroyed.push(entity));
    world.onRemove(ChildOf, (_child, parent) => parentHealth.push(parent.get(Health)?.value));

    root.destroy();

    // Children go newest first and each follows its own children. An owner goes before what it owns.
    expect(destroyed).toEqual([newer, grandchild, older, root, item]);
    expect(parentHealth).toEqual([7, undefined, 7]);
    expect(world.query(ChildOf('*')).length).toBe(0);
  });

  it('should destroy targets when autoDestroy is target', () => {
    const Contains = relation({ autoDestroy: 'target' });

    const container = world.spawn();
    const itemA = world.spawn();
    const itemB = world.spawn();

    container.add(Contains(itemA), Contains(itemB));

    expect(world.has(container)).toBe(true);
    expect(world.has(itemA)).toBe(true);
    expect(world.has(itemB)).toBe(true);

    container.destroy();

    expect(world.has(container)).toBe(false);
    expect(world.has(itemA)).toBe(false);
    expect(world.has(itemB)).toBe(false);
  });

  it('should create stores for relations', () => {
    const Contains = relation({ store: { amount: 0 } });

    const inventory = world.spawn();
    const gold = world.spawn();
    const silver = world.spawn();

    // Can add with initial values
    inventory.add(Contains(gold, { amount: 5 }));

    // Or add and set later
    inventory.add(Contains(silver));
    inventory.set(Contains(silver), { amount: 12 });

    expect(Contains(gold)).not.toBe(Contains(silver));
    expect(inventory.get(Contains(gold))!.amount).toBe(5);
    expect(inventory.get(Contains(silver))!.amount).toBe(12);

    // @ts-expect-error pair values are typed by the store
    Contains(gold, { count: 5 });
  });

  it('requires a value for required store fields', () => {
    class Item {}
    const Holds = relation({ store: { item: required<Item>(), count: 1 } });
    const item = new Item();
    const target = world.spawn();

    // Only add needs the values. Reads name the pair without them.
    const holder = world.spawn(Holds(target, { item }));
    expect(holder.get(Holds(target))).toEqual({ item, count: 1 });

    const other = world.spawn();
    // @ts-expect-error the pair carries no values
    expect(() => other.add(Holds(target))).toThrow('REQUIRED_VALUE');
    expect(other.has(Holds(target))).toBe(false);
  });

  it('can upsert relation data', () => {
    const Contains = relation({ store: { amount: 0 } });

    const inventory = world.spawn();
    const gold = world.spawn();

    inventory.upsert(Contains(gold), { amount: 5 });
    expect(inventory.get(Contains(gold))!.amount).toBe(5);

    inventory.upsert(Contains(gold), { amount: 12 });
    expect(inventory.get(Contains(gold))!.amount).toBe(12);
    expect(inventory.targetsFor(Contains)).toEqual([gold]);
  });

  it('can retry an exclusive replacement when the record factory throws', () => {
    const Link = relation({
      exclusive: true,
      store: {
        weight: (): number => {
          throw new Error('replacement failed');
        },
      },
    });
    const first = world.spawn();
    const second = world.spawn();
    const source = world.spawn(Link(first, { weight: 1 }));
    const entered = vi.fn();
    world.onEnter([Link(second)], (entity) => entered(entity.get(Link(second))));

    expect(() => source.add(Link(second))).toThrow('replacement failed');
    expect(entered).not.toHaveBeenCalled();
    expect(world.queryFirst(Link('*'))).toBeUndefined();
    expect(source.targetFor(Link)).toBeUndefined();

    source.add(Link(second, { weight: 2 }));
    expect(entered).toHaveBeenCalledExactlyOnceWith({ weight: 2 });
  });

  it('keeps an exclusive replacement when onExit throws', () => {
    const Link = relation({ exclusive: true, store: { weight: 0 } });
    const first = world.spawn();
    const second = world.spawn();
    const source = world.spawn(Link(first, { weight: 1 }));
    world.onExit([Link(first)], () => {
      throw new Error('exit failed');
    });

    expect(() => source.add(Link(second, { weight: 2 }))).toThrow('exit failed');
    expect(source.targetFor(Link)).toBe(second);
    expect(source.get(Link(second))).toEqual({ weight: 2 });
    expect(world.queryFirst(Link('*'))).toBe(source);
  });

  it('has no record for relations without a store', () => {
    const ChildOf = relation();
    const parent = world.spawn();
    const child = world.spawn(ChildOf(parent));

    // Presence is answered by has, so a pair without data reads like a missing one.
    expect(child.has(ChildOf(parent))).toBe(true);
    expect(child.get(ChildOf(parent))).toBeUndefined();
    expect(record(ChildOf)).toBeUndefined();
  });

  it('should query all relations with a wildcard', () => {
    const Contains = relation();

    const inventory = world.spawn();
    const shop = world.spawn();
    const gold = world.spawn();
    const silver = world.spawn();

    inventory.add(Contains(gold));
    inventory.add(Contains(silver));

    let relations = world.query(Contains('*'));
    expect(relations.length).toBe(1);
    expect(relations).toContain(inventory);

    shop.add(Contains(gold));

    relations = world.query(Contains('*'));
    expect(relations.length).toBe(2);
    expect(relations).toContain(inventory);
    expect(relations).toContain(shop);

    // Wildcard '*' should return all entities with Contains relation
    relations = world.query(Contains('*'));
    expect(relations.length).toBe(2);
    expect(relations).toContain(inventory);
    expect(relations).toContain(shop);
  });

  it('needs a target or the wildcard in a query and in its modifiers', () => {
    const Contains = relation();

    // @ts-expect-error the relation is not called
    expect(() => world.query(Contains)).toThrow('RELATION_TARGET');
    // @ts-expect-error the relation is not called
    expect(() => Not(Contains)).toThrow('RELATION_TARGET');
    // @ts-expect-error the relation is not called
    expect(() => Or(Contains)).toThrow('RELATION_TARGET');
    // @ts-expect-error the relation is not called
    expect(() => createAdded()(Contains)).toThrow('RELATION_TARGET');
    // @ts-expect-error the relation is not called
    expect(() => createChanged()(Contains)).toThrow('RELATION_TARGET');
  });

  it('should query a specific relation targeting an entity', () => {
    const ChildOf = relation();

    const root = world.spawn();
    const child1 = world.spawn(ChildOf(root));
    const child2 = world.spawn(ChildOf(root));
    const leaf = world.spawn(ChildOf(child2));

    const childrenOfRoot = world.query(ChildOf(root));
    const childrenOfChild2 = world.query(ChildOf(child2));

    expect(childrenOfRoot.length).toBe(2);
    expect(childrenOfRoot).toContain(child1);
    expect(childrenOfRoot).toContain(child2);

    expect(childrenOfChild2.length).toBe(1);
    expect(childrenOfChild2).toContain(leaf);
  });

  it.each(['destroy', 'reset'] as const)('ignores a stale relation target after %s', (operation) => {
    const ChildOf = relation();
    const oldParent = world.spawn();
    world.spawn(ChildOf(oldParent));
    if (operation === 'destroy') oldParent.destroy();
    else world.reset();

    const newParent = world.spawn();
    expect(newParent.id()).toBe(oldParent.id());
    expect(newParent).not.toBe(oldParent);
    const child = world.spawn(ChildOf(newParent));

    expect(world.query(ChildOf(oldParent))).toHaveLength(0);
    expect(world.queryFirst(ChildOf(oldParent))).toBeUndefined();
    expect(world.query(ChildOf(newParent)).toArray()).toEqual([child]);
    expect(world.queryFirst(ChildOf(newParent))).toBe(child);
  });

  it('should keep target queries working after a target is destroyed', () => {
    const ChildOf = relation();
    const Mesh = trait();

    const kept = world.spawn();
    const dropped = world.spawn();
    const keptChild = world.spawn(Mesh, ChildOf(kept));
    const droppedChild = world.spawn(Mesh, ChildOf(dropped));
    const keptQuery = createQuery(Mesh, ChildOf(kept));
    const droppedQuery = createQuery(Mesh, ChildOf(dropped));
    const meshesOrChildren = world.query(Or(Mesh, ChildOf(dropped)));
    const onRemove = vi.fn();
    world.onExit(droppedQuery, onRemove);

    expect([...world.query(keptQuery)]).toEqual([keptChild]);
    expect([...world.query(droppedQuery)]).toEqual([droppedChild]);
    expect(meshesOrChildren).toHaveLength(2);
    expect(world.query(Mesh, ChildOf(kept), ChildOf(dropped)).length).toBe(0);

    dropped.destroy();
    expect(meshesOrChildren).toHaveLength(0);
    meshesOrChildren.destroyAll();
    expect(world.query(Mesh)).toHaveLength(2);
    expect(onRemove).toHaveBeenCalledOnce();
    expect(onRemove).toHaveBeenCalledWith(droppedChild);
    expect(world.query(droppedQuery)).toHaveLength(0);

    const recycled = world.spawn();
    expect(recycled.id()).toBe(dropped.id());
    const recycledChild = world.spawn(Mesh, ChildOf(recycled));
    expect([...world.query(Mesh, ChildOf(recycled))]).toEqual([recycledChild]);
    expect(world.query(droppedQuery)).toHaveLength(0);

    const lateChild = world.spawn(Mesh, ChildOf(kept));
    expect(members([...world.query(keptQuery)])).toEqual(members([keptChild, lateChild]));
  });

  it('should update queries with multiple relations when a target is destroyed', () => {
    const Likes = relation();
    const Follows = relation();
    const Mesh = trait();
    const target = world.spawn();
    const otherTarget = world.spawn();
    const subject = world.spawn(Mesh, Likes(target), Follows(target), Likes(otherTarget));
    const combined = createQuery(Mesh, Likes(target), Follows(target));
    const shared = createQuery(Mesh, Likes(target), Likes(otherTarget));
    const kept = createQuery(Mesh, Likes(otherTarget));
    const wildcard = createQuery(Mesh, Likes('*'));
    const onRemove = vi.fn();
    world.onExit(combined, onRemove);

    expect([...world.query(combined)]).toEqual([subject]);
    expect([...world.query(shared)]).toEqual([subject]);
    expect([...world.query(kept)]).toEqual([subject]);
    expect([...world.query(wildcard)]).toEqual([subject]);

    target.destroy();

    expect(onRemove).toHaveBeenCalledOnce();
    expect(onRemove).toHaveBeenCalledWith(subject);
    expect(world.query(combined)).toHaveLength(0);
    expect(world.query(shared)).toHaveLength(0);
    expect([...world.query(kept)]).toEqual([subject]);
    expect([...world.query(wildcard)]).toEqual([subject]);

    otherTarget.destroy();

    expect(world.query(kept)).toHaveLength(0);
    expect(world.query(wildcard)).toHaveLength(0);
  });

  it('removes the relation trait when its last target is destroyed', () => {
    const Targets = relation();

    const subject = world.spawn();
    const target = world.spawn();
    const otherTarget = world.spawn();

    subject.add(Targets(target));
    subject.add(Targets(otherTarget));

    // Sanity check: relation pair exists and base trait is present
    expect(subject.has(Targets(target))).toBe(true);
    expect(subject.has(Targets(otherTarget))).toBe(true);
    expect(subject.has(Targets('*'))).toBe(true);

    // Destroy the target entity
    target.destroy();

    // Should still have the other target
    expect(subject.has(Targets(target))).toBe(false);
    expect(subject.has(Targets(otherTarget))).toBe(true);
    expect(subject.targetsFor(Targets)).toEqual([otherTarget]);
    expect(subject.has(Targets('*'))).toBe(true);

    otherTarget.destroy();

    // The specific relation to that target should be removed...
    expect(subject.has(Targets(target))).toBe(false);
    expect(subject.has(Targets(otherTarget))).toBe(false);
    expect(subject.targetsFor(Targets)).toEqual([]);

    // ...and the underlying relation trait itself should be removed
    expect(subject.has(Targets('*'))).toBe(false);
  });

  it('should remove all relations with a wildcard', () => {
    const Likes = relation();

    const person = world.spawn();
    const apple = world.spawn();
    const banana = world.spawn();

    person.add(Likes(apple));
    person.add(Likes(banana));

    person.remove(Likes('*'));

    expect(person.has(Likes(apple))).toBe(false);
    expect(person.has(Likes(banana))).toBe(false);
  });

  it('should keep wildcard trait when removing one of multiple relations to the same target', () => {
    const Likes = relation();
    const Fears = relation();

    const person = world.spawn();
    const dragon = world.spawn();

    // Person both likes and fears the dragon
    person.add(Likes(dragon));
    person.add(Fears(dragon));

    // Person should have both relations
    expect(person.has(Fears(dragon))).toBe(true);
    expect(person.has(Likes(dragon))).toBe(true);

    // Remove only the Likes relation
    person.remove(Likes(dragon));

    // Person should still fear the dragon
    expect(person.has(Fears(dragon))).toBe(true);
    expect(person.has(Likes(dragon))).toBe(false);
  });

  it('should ignore data on re-add', () => {
    const Contains = relation({ store: { amount: 0 } });
    const container = world.spawn();
    const item = world.spawn();

    container.add(Contains(item, { amount: 5 }));
    expect(container.get(Contains(item))?.amount).toBe(5);

    // Re-adding with different data should be ignored
    container.add(Contains(item, { amount: 10 }));
    expect(container.get(Contains(item))?.amount).toBe(5);
  });

  it('should support relation-only query with each', () => {
    const ChildOf = relation();

    const parent = world.spawn();
    const child1 = world.spawn(ChildOf(parent));
    const child2 = world.spawn(ChildOf(parent));
    const child3 = world.spawn(ChildOf(parent));

    const visited: number[] = [];

    world.query(ChildOf(parent), Self).each((entity) => {
      visited.push(entity);
    });

    expect(visited.length).toBe(3);
    expect(visited).toContain(child1);
    expect(visited).toContain(child2);
    expect(visited).toContain(child3);
  });

  it('keeps a concrete target view live as sources join and leave', () => {
    const ChildOf = relation();
    const parent = world.spawn();
    const children = world.query(ChildOf(parent));
    const first = world.spawn(ChildOf(parent));
    const second = world.spawn(ChildOf(parent));
    const snapshot = children.toArray();

    expect(snapshot).toEqual([first, second]);
    first.remove(ChildOf(parent));
    expect(children.toArray()).toEqual([second]);
    second.destroy();
    expect(children.toArray()).toEqual([]);
    expect(snapshot).toEqual([first, second]);
  });

  it('relation-only queries should tolerate relation removal during iteration', () => {
    const ChildOf = relation();

    const parent = world.spawn();
    const child1 = world.spawn(ChildOf(parent));
    const child2 = world.spawn(ChildOf(parent));
    const child3 = world.spawn(ChildOf(parent));

    const visited: number[] = [];
    world.query(ChildOf(parent), Self).each((entity) => {
      visited.push(entity);
      entity.remove(ChildOf(parent));
    });

    expect(visited).toHaveLength(3);
    expect(visited).toContain(child1);
    expect(visited).toContain(child2);
    expect(visited).toContain(child3);
    expect(world.query(ChildOf(parent))).toHaveLength(0);
  });

  it('keeps the query of each parent current as its children change', () => {
    const ChildOf = relation({ exclusive: true });
    const Weapon = trait();

    const parent = world.spawn();
    const other = world.spawn();
    const child = world.spawn(Weapon, ChildOf(parent));
    const armed = world.query(Weapon, ChildOf(parent));
    const armedOfOther = world.query(Weapon, ChildOf(other));
    expect(armed.toArray()).toEqual([child]);

    // A trait the query reads leaves and returns.
    child.remove(Weapon);
    expect(armed).toHaveLength(0);
    child.add(Weapon);
    expect(armed.toArray()).toEqual([child]);

    // The child moves to the other parent.
    child.add(ChildOf(other));
    expect(armed).toHaveLength(0);
    expect(armedOfOther.toArray()).toEqual([child]);

    child.destroy();
    expect(armedOfOther).toHaveLength(0);
  });

  it('queries should support relations with modifiers and traits', () => {
    const ChildOf = relation();
    const Weapon = trait();

    const parent = world.spawn();
    const child1 = world.spawn(ChildOf(parent), Weapon); // Has weapon
    const child2 = world.spawn(ChildOf(parent)); // No weapon

    // Query for children WITHOUT weapon
    const notResult = world.query(ChildOf(parent), Not(Weapon));

    expect(notResult.length).toBe(1);
    expect(notResult).toContain(child2);
    expect(notResult).not.toContain(child1);

    const weaponResult = world.query(ChildOf(parent), Weapon);
    expect(weaponResult.length).toBe(1);
    expect(weaponResult).toContain(child1);
    expect(weaponResult).not.toContain(child2);
  });

  it('Not excludes entities holding a specific pair', () => {
    const ChildOf = relation();
    const Unit = trait();

    const player = world.spawn();
    const enemy = world.spawn();
    const ofPlayer = world.spawn(Unit, ChildOf(player));
    const ofEnemy = world.spawn(Unit, ChildOf(enemy));
    const orphan = world.spawn(Unit);

    expect(members(world.query(Unit, Not(ChildOf(player))).toArray())).toEqual(
      members([ofEnemy, orphan])
    );
    // Other queries on the same relation keep their own results.
    expect(world.query(Unit, ChildOf(player)).toArray()).toEqual([ofPlayer]);
    expect(world.query(Unit, Not(ChildOf('*'))).toArray()).toEqual([orphan]);
    expect(world.query(Unit, Not(ChildOf('*'))).toArray()).toEqual([orphan]);

    // Membership follows the pair as it is added and removed.
    orphan.add(ChildOf(player));
    ofPlayer.remove(ChildOf(player));
    expect(members(world.query(Unit, Not(ChildOf(player))).toArray())).toEqual(
      members([ofEnemy, ofPlayer])
    );

    // An entity spawned later is matched too.
    const late = world.spawn(Unit);
    expect(world.query(Unit, Not(ChildOf(player)))).toContain(late);
  });

  it('Not on a pair checks one target of a relation with many', () => {
    const Likes = relation();
    const Unit = trait();

    const apples = world.spawn();
    const pears = world.spawn();
    const both = world.spawn(Unit, Likes(apples), Likes(pears));
    const onlyPears = world.spawn(Unit, Likes(pears));

    expect(world.query(Unit, Not(Likes(apples))).toArray()).toEqual([onlyPears]);
    expect(world.query(Unit, Likes(pears), Not(Likes(apples))).toArray()).toEqual([onlyPears]);

    both.remove(Likes(apples));
    expect(members(world.query(Unit, Not(Likes(apples))).toArray())).toEqual(
      members([onlyPears, both])
    );
  });

  it('Not on a pair keeps matching after its target is destroyed', () => {
    const ChildOf = relation();
    const Unit = trait();

    const player = world.spawn();
    const child = world.spawn(Unit, ChildOf(player));
    const added = vi.fn();
    world.onEnter([Unit, Not(ChildOf(player))], added);

    expect(world.query(Unit, Not(ChildOf(player)))).toHaveLength(0);

    player.destroy();

    expect(added).toHaveBeenCalledWith(child);
    expect(world.query(Unit, Not(ChildOf(player))).toArray()).toEqual([child]);
  });

  it('Not accepts a pair with a target query', () => {
    const ChildOf = relation();
    const Unit = trait();
    const IsHostile = trait();

    const hostile = world.spawn(IsHostile);
    const friendly = world.spawn();
    const ofHostile = world.spawn(Unit, ChildOf(hostile));
    const ofFriendly = world.spawn(Unit, ChildOf(friendly));

    expect(world.query(Unit, Not(ChildOf(IsHostile))).toArray()).toEqual([ofFriendly]);

    // The result follows the targets as they enter and leave the target query.
    friendly.add(IsHostile);
    hostile.remove(IsHostile);
    expect(world.query(Unit, Not(ChildOf(IsHostile))).toArray()).toEqual([ofHostile]);
  });

  it('Or matches entities holding any of its pairs or traits', () => {
    const ChildOf = relation();
    const Unit = trait();
    const IsBoss = trait();

    const red = world.spawn();
    const blue = world.spawn();
    const green = world.spawn();
    const ofRed = world.spawn(Unit, ChildOf(red));
    const ofBlue = world.spawn(Unit, ChildOf(blue));
    const ofGreen = world.spawn(Unit, ChildOf(green));
    const boss = world.spawn(Unit, IsBoss);
    world.spawn(Unit);

    expect(members(world.query(Unit, Or(ChildOf(red), ChildOf(blue))).toArray())).toEqual(
      members([ofRed, ofBlue])
    );
    expect(members(world.query(Unit, Or(ChildOf(red), IsBoss)).toArray())).toEqual(
      members([ofRed, boss])
    );

    // Membership follows both the pairs and the traits of the or term.
    ofGreen.add(ChildOf(red));
    boss.remove(IsBoss);
    ofBlue.add(IsBoss);
    expect(members(world.query(Unit, Or(ChildOf(red), IsBoss)).toArray())).toEqual(
      members([ofRed, ofGreen, ofBlue])
    );

    // Nothing enters through spawn alone when the or term is the whole query.
    world.spawn();
    expect(members(world.query(Or(ChildOf(red), IsBoss)).toArray())).toEqual(
      members([ofRed, ofBlue, ofGreen])
    );
  });

  it('should emit add/remove events when switching an exclusive relation target', () => {
    const Parent = relation({ exclusive: true });

    const subject = world.spawn();
    const targetA = world.spawn();
    const targetB = world.spawn();

    const adds: Array<{ entity: number; target?: number }> = [];
    const removes: Array<{ entity: number; target?: number }> = [];

    const unsubAdd = world.onAdd(Parent, (e, t) => adds.push({ entity: e, target: t }));
    const unsubRemove = world.onRemove(Parent, (e, t) => removes.push({ entity: e, target: t }));

    // First add
    subject.add(Parent(targetA));
    expect(adds).toEqual([{ entity: subject, target: targetA }]);

    // Switch targets: should fire remove for old, add for new
    subject.add(Parent(targetB));
    expect(removes).toEqual([{ entity: subject, target: targetA }]);
    expect(adds).toEqual([
      { entity: subject, target: targetA },
      { entity: subject, target: targetB },
    ]);
    expect(subject.targetFor(Parent)).toBe(targetB);

    unsubAdd();
    unsubRemove();
  });

  it.each(['onAdd', 'onRemove', 'onChange'] as const)(
    '%s should accept relation pairs and filter by target',
    (hook) => {
      const ChildOf = relation({ store: { order: 0 } });
      const parentA = world.spawn();
      const parentB = world.spawn();
      const childA = world.spawn();
      const childB = world.spawn();
      // Removals and changes report on pairs that exist before the hooks subscribe.
      if (hook !== 'onAdd') {
        childA.add(ChildOf(parentA));
        childB.add(ChildOf(parentB));
      }

      const onTrait = vi.fn();
      const onWildcard = vi.fn();
      const onParentA = vi.fn();

      const unsubTrait = world[hook](ChildOf, onTrait);
      const unsubWildcard = world[hook](ChildOf('*'), onWildcard);
      const unsubParentA = world[hook](ChildOf(parentA), onParentA);

      const trigger = {
        onAdd: (child: Entity, parent: Entity) => child.add(ChildOf(parent)),
        onRemove: (child: Entity, parent: Entity) => child.remove(ChildOf(parent)),
        onChange: (child: Entity, parent: Entity) => child.set(ChildOf(parent), { order: 1 }),
      }[hook];
      trigger(childA, parentA);
      trigger(childB, parentB);

      expect(onTrait).toHaveBeenCalledTimes(2);
      expect(onTrait).toHaveBeenNthCalledWith(1, childA, parentA);
      expect(onTrait).toHaveBeenNthCalledWith(2, childB, parentB);

      expect(onWildcard).toHaveBeenCalledTimes(2);
      expect(onWildcard).toHaveBeenNthCalledWith(1, childA, parentA);
      expect(onWildcard).toHaveBeenNthCalledWith(2, childB, parentB);

      expect(onParentA).toHaveBeenCalledTimes(1);
      expect(onParentA).toHaveBeenCalledWith(childA, parentA);

      unsubTrait();
      unsubWildcard();
      unsubParentA();
    }
  );

  it('onRemove callback should still have access to the relation target and its data', () => {
    const Contains = relation({ store: { amount: 0 } });

    const inventory = world.spawn();
    const gold = world.spawn();

    inventory.add(Contains(gold, { amount: 42 }));

    const removeCb = vi.fn((entity: typeof inventory, target: typeof gold) => {
      // The relation pair should still be present during onRemove
      expect(entity.has(Contains(target))).toBe(true);
      // The store data should still be readable
      expect(entity.get(Contains(target))?.amount).toBe(42);
      // targetFor should still resolve the target
      expect(entity.targetFor(Contains)).toBe(target);
    });

    world.onRemove(Contains, removeCb);
    inventory.remove(Contains(gold));

    expect(removeCb).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('onEnter can read the new relation pair, exclusive: %s', (exclusive) => {
    const Link = relation({ exclusive, store: { weight: 0 } });
    const Visible = trait();
    const first = world.spawn();
    const second = world.spawn();
    const source = world.spawn(Visible);
    const wildcard = vi.fn();
    const concrete = vi.fn();
    world.onEnter([Link('*')], (entity) => {
      wildcard(
        entity.targetFor(Link),
        entity.get(Link(first)),
        world.queryFirst(Visible, Link(first))
      );
    });
    for (const target of [first, second]) {
      world.onEnter([Link(target)], (entity) => {
        concrete(target, entity.get(Link(target)));
      });
    }

    source.add(Link(first, { weight: 7 }));
    source.add(Link(second, { weight: 11 }));

    expect(wildcard.mock.calls).toEqual([[first, { weight: 7 }, source]]);
    expect(concrete.mock.calls).toEqual([
      [first, { weight: 7 }],
      [second, { weight: 11 }],
    ]);
  });

  it.each([false, true])(
    'tracks every relation addition with initialized data, exclusive: %s',
    (exclusive) => {
      const Link = relation({ exclusive, store: { weight: 0 } });
      const first = world.spawn();
      const second = world.spawn();
      const entity = world.spawn();
      const Changed = createChanged();
      const Filtered = createChanged();
      world.query(Changed(Link('*')));
      world.query(Filtered(Link('*')), Link(second));
      const entered = vi.fn();
      world.onEnter([Changed(Link('*'))], entered);
      const changes = vi.fn();
      const filtered = vi.fn();
      world.onChange(Link, (source, target) => changes(source, target, source.get(Link(target))));
      entity.onChange(Link(second), filtered);

      entity.add(Link(first, { weight: 1 }));
      expect(entered).toHaveBeenCalledExactlyOnceWith(entity);
      expect(changes).toHaveBeenLastCalledWith(entity, first, { weight: 1 });
      expect(world.query(Changed(Link('*'))).toArray()).toEqual([entity]);
      expect(world.query(Filtered(Link('*')), Link(second)).length).toBe(0);
      expect(filtered).not.toHaveBeenCalled();

      entity.add(Link(second, { weight: 2 }));
      expect(entered).toHaveBeenCalledTimes(2);
      expect(changes).toHaveBeenLastCalledWith(entity, second, { weight: 2 });
      expect(world.query(Changed(Link('*'))).toArray()).toEqual([entity]);
      expect(world.query(Filtered(Link('*')), Link(second)).toArray()).toEqual([entity]);
      expect(filtered).toHaveBeenCalledExactlyOnceWith(entity, second);

      entity.add(Link(second, { weight: 99 }));
      entity.remove(Link(second));
      expect(changes).toHaveBeenCalledTimes(2);
      expect(filtered).toHaveBeenCalledTimes(1);
      expect(world.query(Changed(Link('*'))).length).toBe(0);
    }
  );

  it('should emit change events when a relation is added or its store is updated', () => {
    const ChildOf = relation({ store: { order: 0 } });

    const changes: Array<{ entity: number; target?: number }> = [];
    const unsub = world.onChange(ChildOf, (e, t) => changes.push({ entity: e, target: t }));

    const parent = world.spawn();
    const child = world.spawn(ChildOf(parent));

    expect(changes).toEqual([{ entity: child, target: parent }]);

    // Update relation store
    child.set(ChildOf(parent), { order: 1 });
    expect(changes).toEqual([
      { entity: child, target: parent },
      { entity: child, target: parent },
    ]);

    // Update again
    child.set(ChildOf(parent), { order: 2 });
    expect(changes).toEqual([
      { entity: child, target: parent },
      { entity: child, target: parent },
      { entity: child, target: parent },
    ]);

    unsub();
  });
});
