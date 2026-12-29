import {
  $internal,
  createChanged,
  createWorld,
  Global,
  identifier,
  Not,
  Or,
  type QueryParameter,
  Read,
  relation,
  trait,
  Where,
  type World,
} from '@koota/core';
import { describe, expect, it } from 'vitest';
import {
  getQueryName,
  getQueryTerms,
  readQueries,
  readQueryArchetypes,
  readQueryCount,
  readQueryEntities,
} from '../src/queries/queries';
import { getTraitName } from '../src/traits/trait-info';

const Position = trait({ x: 0 });
const IsPlayer = trait();
const IsPicked = trait().setStorage('sparse');
const IsFrozen = trait().setStorage('sparse');
const ChildOf = relation({ exclusive: true });
const Id = identifier<string>();
const position = getTraitName(Position);
const player = getTraitName(IsPlayer);

function populate(world: World) {
  const parent = world.spawn(Position({ x: 1 }), IsPlayer, IsPicked, Id('root'));
  world.spawn(Position, IsPicked, IsFrozen);
  world.spawn(Position, ChildOf(parent));
  world.spawn(IsPlayer, IsFrozen);
  world.spawn();
  return parent;
}

describe('queries', () => {
  it('finds what each query of the app finds', () => {
    const world = createWorld();
    const parent = populate(world);
    const everyKind: QueryParameter[][] = [
      [Position],
      [Position, Not(IsPlayer)],
      [Position, IsPicked],
      [Position, Not(IsPicked)],
      [Or(IsPlayer, IsPicked)],
      [Position, Or(IsFrozen, IsPlayer)],
      [Read(Position), IsPlayer],
      [ChildOf(parent)],
      [ChildOf('*')],
      [Id('root')],
      [Position, Where(Position, ({ x }) => x === 1)],
    ];

    for (const parameters of everyKind) {
      const expected = [...world.query(...parameters)].sort((a, b) => a - b);
      const query = readQueries(world).at(-1)!;
      expect(readQueryEntities(world, query).sort((a, b) => a - b)).toEqual(expected);
      expect(readQueryCount(world, query)).toBe(expected.length);
      expect(expected.length).toBeGreaterThan(0);
      const counts = [...readQueryArchetypes(world, query).values()];
      expect(counts.reduce((sum, count) => sum + count)).toBe(expected.length);
    }
  });

  it('leaves changes for the app to find', () => {
    const world = createWorld();
    const Changed = createChanged();
    const parent = populate(world);
    world.query(Changed(Position));
    const query = readQueries(world)[0];

    world.set(parent, Position, { x: 2 });
    readQueryEntities(world, query);
    readQueryCount(world, query);
    expect([...world.query(Changed(Position))]).toEqual([parent]);
    expect(readQueryEntities(world, query)).toEqual([parent]);
  });

  it('names a query by its terms and lists the traits they are about', () => {
    const world = createWorld();
    const parent = populate(world);
    const Changed = createChanged();
    world.query(Changed(Position), Not(IsPlayer), ChildOf(parent));
    const query = readQueries(world)[0];

    const childOf = getTraitName(ChildOf[$internal].trait);
    // The parent goes by its identifier.
    const target = 'root';
    expect(getQueryName(world, query)).toBe(
      `Changed(${position}), Not(${player}), ${childOf}(${target})`
    );
    expect(getQueryTerms(world, query.parameters)).toEqual([
      { trait: Position, use: 'changed' },
      { trait: IsPlayer, use: 'not' },
      { trait: ChildOf[$internal].trait, use: target },
    ]);
  });

  it('names the traits of the world that stand among others', () => {
    const world = createWorld();
    const Time = trait({ now: 0 });
    world.add(Time);
    world.query(Read(Position, Global(Time)));
    expect(getQueryName(world, readQueries(world)[0])).toBe(
      `Read(${position}, Global(${getTraitName(Time)}))`
    );
  });
});
