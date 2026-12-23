/**
 * Units that steer by their squad and change squad now and then.
 *
 * Dimensions: light and hot data, uniform and steady traits, one parent that is rewired,
 * headless.
 * Axes tested: links from none to one parent (the field control) and traits from uniform to
 * varied (12 kinds).
 *
 * Every unit belongs to a squad. A frame moves 1 unit in 32 to another squad, advances the rally
 * point of every squad, steers every unit toward the rally point of its own squad, moves every
 * unit and lets each squad resupply its members.
 *
 * A table holds a unit's traits by row while a relation holds its targets by entity id. The steer
 * walk reads both, so it crosses from one layout to the other for every unit. The resupply walk
 * starts from the relation and reaches into the tables. The move walk reads tables alone.
 *
 * The groups vary two things apart from each other. Units share one set of traits or are spread
 * over 12, and the squad is held by a relation or by a plain field in the table. The field is the
 * control with no crossing. It has no list of members, so it resupplies in one walk over units.
 *
 * The same workload is written for Flecs and Bevy in benches/native. All of them must reach the
 * same checksum, so a change to the work here has to be made there too.
 */
import { assert, bench } from '@pmndrs/labs';
import { createWorld, R, type Entity } from 'koota';
import { group } from '../../group';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';
import { armors, Health, MemberOf, Position, Rally, roles, Squad, Supply, Velocity } from './traits';

const MASK = COUNT - 1;

type Vec2 = { x: number; y: number };

function createSquads(kinds: 1 | 12, membership: 'relation' | 'field') {
  const byRelation = membership === 'relation';
  const world = createWorld();
  const squadCount = COUNT / 16;
  const squads = Array.from({ length: squadCount }, (_, i) =>
    world.spawn(Rally({ x: i + 0.5, y: i * 0.5 + 0.25 }), Supply({ value: i + 0.5 }))
  );
  // Squads and kinds are mixed, so units that share a squad are neither neighbors nor alike.
  const squadOf = Uint16Array.from({ length: COUNT }, (_, i) => {
    return (Math.imul(i + 1, 0x9e3779b1) >>> 8) % squadCount;
  });
  const units = Array.from({ length: COUNT }, (_, i) => {
    const kind = (Math.imul(i + 1, 0x85ebca6b) >>> 8) % kinds;
    const squad = squads[squadOf[i]];
    return world.spawn(
      Position({ x: i + 0.5, y: 0.25 }),
      Velocity({ x: 0.5, y: 0.5 }),
      Health({ value: 100.5 }),
      roles[kind % 4],
      armors[Math.floor(kind / 4)],
      byRelation ? MemberOf(squad) : Squad({ entity: squad })
    );
  });
  let frames = 0;

  const transfer = () => {
    const f = frames;
    frames = (frames + 1) & MASK;
    for (let i = 0; i < COUNT / 32; i++) {
      const index = ((((f * (COUNT / 32)) & MASK) + i) * 2731) & MASK;
      const next = (squadOf[index] + 5) % squadCount;
      squadOf[index] = next;
      if (byRelation) units[index].add(MemberOf(squads[next]));
      else units[index].set(Squad, { entity: squads[next] });
    }
  };

  const advance = () => {
    world.query(Rally).each((rally) => {
      rally.x += 1;
      rally.y += 0.5;
    });
  };

  const rallies = world.query(R(Rally));
  function steerTo(position: Readonly<Vec2>, velocity: Vec2, squad: Entity) {
    const rally = rallies.get(squad);
    velocity.x = (rally.x - position.x) * 0.125;
    velocity.y = (rally.y - position.y) * 0.125;
  }
  function steerToField(position: Readonly<Vec2>, velocity: Vec2, squad: { entity: number }) {
    steerTo(position, velocity, squad.entity as Entity);
  }
  const steer = byRelation
    ? () => world.query(R(Position), Velocity, MemberOf('*')).each(steerTo)
    : () => world.query(R(Position), Velocity, R(Squad)).each(steerToField);

  const move = () => {
    world.query(Position, R(Velocity)).each((position, velocity) => {
      position.x += velocity.x;
      position.y += velocity.y;
    });
  };

  const supplies = world.query(R(Supply));
  const supply = { value: 0.5 };
  function resupplyMember(health: { value: number }) {
    health.value = health.value * 0.5 + supply.value;
  }
  function resupplyByField(health: { value: number }, squad: { entity: number }) {
    health.value = health.value * 0.5 + supplies.get(squad.entity as Entity).value;
  }
  const resupply = byRelation
    ? () => {
        for (let i = 0; i < squads.length; i++) {
          supply.value = supplies.get(squads[i]).value;
          world.query(MemberOf(squads[i]), Health).each(resupplyMember);
        }
      }
    : () => world.query(Health, R(Squad)).each(resupplyByField);

  const frame = () => {
    transfer();
    advance();
    steer();
    move();
    resupply();
  };

  /** Sums the units in spawn order, so every engine and layout adds the same numbers alike. */
  const checksum = () => {
    let sum = 0;
    for (let i = 0; i < COUNT; i++) {
      const position = units[i].get(Position)!;
      sum += position.x + position.y * 2 + units[i].get(Health)!.value * 3;
    }
    return sum;
  };

  const check = () => {
    for (let i = 0; i < COUNT; i++) {
      const squad = byRelation ? units[i].targetFor(MemberOf) : units[i].get(Squad)!.entity;
      assert.equal(squad, squads[squadOf[i]]);
    }
    assert.equal(Number.isFinite(checksum()), true);
    return COUNT;
  };

  return { world, frame, transfer, steer, move, resupply, checksum, check };
}

for (const kinds of [1, 12] as const) {
  for (const membership of ['relation', 'field'] as const) {
    const title = `squads ${COUNT}, ${kinds === 1 ? 'one kind' : '12 kinds'}, squad by ${membership}`;
    const tags = membership === 'relation' ? '@squads @relation @hot @dynamic' : '@squads @control';
    group(`${title} ${tags}`, () => {
      for (const part of ['frame', 'transfer', 'steer', 'move', 'resupply'] as const) {
        bench(part, function* () {
          warmWalks();
          warmTraits();
          const squads = createSquads(kinds, membership);
          for (let i = 0; i < 96; i++) squads.frame();
          // The checksum that benches/native prints after the same 96 frames
          assert.equal(squads.checksum(), COUNT === 512 ? 156832.98416872844 : 70033854.1201963);
          yield { bench: squads[part], snapshot: squads.check };
          squads.world.destroy();
        });
      }
    });
  }
}
