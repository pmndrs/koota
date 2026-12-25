import { $internal, createWorld, relation, trait } from '@koota/core';
import { describe, expect, it } from 'vitest';
import { getWorldEntity } from '../src/devtools/model/entity-info';
import {
  readEntityTraits,
  readTraitCounts,
  readTraitEntities,
} from '../src/devtools/model/membership';

const Position = trait({ x: 0, y: 0 });
const IsPlayer = trait();
const IsPicked = trait().setStorage('sparse');
const ChildOf = relation({ exclusive: true });
const childOfTrait = ChildOf[$internal].trait;

describe('membership', () => {
  it('finds the entities a query would, in either storage', () => {
    const world = createWorld();
    const player = world.spawn(Position, IsPlayer, IsPicked);
    const rock = world.spawn(Position, IsPicked);
    const bullet = world.spawn(Position, ChildOf(player));
    world.spawn();

    const expectSameAsQuery = () => {
      const counts = readTraitCounts(world);
      for (const trait of [Position, IsPlayer, IsPicked]) {
        const members = [...world.query(trait)].sort((a, b) => a - b);
        expect(readTraitEntities(world, trait).sort((a, b) => a - b)).toEqual(members);
        expect(counts.get(trait)).toBe(members.length);
      }
    };

    expectSameAsQuery();
    expect(readTraitEntities(world, childOfTrait)).toEqual([bullet]);

    rock.destroy();
    player.remove(IsPlayer);
    expectSameAsQuery();
  });

  it('lists the traits of an entity', () => {
    const world = createWorld();
    const player = world.spawn(Position, IsPlayer, IsPicked);
    const bullet = world.spawn(ChildOf(player), Position);

    expect(readEntityTraits(world, player)).toEqual([Position, IsPlayer, IsPicked]);
    expect(readEntityTraits(world, bullet)).toEqual([Position, childOfTrait]);

    bullet.destroy();
    expect(readEntityTraits(world, bullet)).toEqual([]);
  });

  it('finds the world entity, which a query skips', () => {
    const world = createWorld();
    world.add(IsPlayer, IsPicked);
    const player = world.spawn(IsPlayer);
    const worldEntity = getWorldEntity(world);

    expect(readTraitEntities(world, IsPlayer)).toEqual([worldEntity, player]);
    expect(readTraitEntities(world, IsPicked)).toEqual([worldEntity]);
    expect(readTraitCounts(world).get(IsPlayer)).toBe(2);
    expect(readTraitCounts(world).get(IsPicked)).toBe(1);
  });

  it('is empty for traits the world has never seen', () => {
    const world = createWorld();
    const Unused = trait();

    expect(readTraitEntities(world, Unused)).toEqual([]);
    expect(readTraitCounts(world).has(Unused)).toBe(false);
  });
});
