/**
 * The frame of scenarios/particles as the comparison runs it. Queries are kept outside the frame
 * and the move and age walks read the columns, as the systems of the other engines do.
 */
import { assert } from '@pmndrs/labs';
import { createWorld, R, Self, trait, type Entity } from 'koota';
import { COUNT } from '../../../size';

export function createScenario(storage?: 'table' | 'sparse') {
  const world = createWorld();
  const born = COUNT / 32;
  const Position = trait({ x: 0, y: 0 });
  // Steps are a half and a quarter so the columns hold floats, as an app's do. They add without
  // rounding in any walk order.
  const Velocity = trait({ x: 0.5, y: 0.25 });
  const Age = trait({ frames: 0 });
  // Heat comes and goes on a live particle.
  const Heat = trait({ value: 0 });
  if (storage) Heat.setStorage(storage);

  function cool(heat: { value: number }, entity: Entity) {
    if (--heat.value === 0) entity.remove(Heat);
  }

  const moving = world.query(Position, R(Velocity));
  const burning = world.query(Heat, Self);
  const aging = world.query(Age);

  // The columns hold only while no entity leaves, so the dead are destroyed after the walk.
  const dying: Entity[] = [];
  const ageAll = () => {
    for (const { table, archetype } of aging.tables()) {
      const { count, columns } = table;
      const { frames } = columns;
      const { entities } = archetype;
      for (let row = 0; row < count; row++) if (++frames[row] === 16) dying.push(entities[row]);
    }
    for (const entity of dying) entity.destroy();
    dying.length = 0;
  };

  const newborn: Entity[] = [];
  const frame = () => {
    // Last frame's newborns are alive, so setting them alight changes a live entity.
    for (let i = 0; i < newborn.length; i += 2) newborn[i].add(Heat({ value: 4 }));
    for (let i = 0; i < born; i++) newborn[i] = world.spawn(Position({ x: i + 0.5 }), Velocity, Age);
    for (const { table } of moving.tables()) {
      const [position, velocity] = table.columns;
      const { count } = table;
      for (let row = 0; row < count; row++) {
        position.x[row] += velocity.x[row];
        position.y[row] += velocity.y[row];
      }
    }
    burning.each(cool);
    ageAll();
  };

  const checksum = () => {
    let count = 0,
      x = 0,
      y = 0,
      heat = 0;
    world.query(Position, R(Velocity)).each((p) => {
      count++;
      x += p.x;
      y += p.y;
    });
    world.query(Heat, Self).each((h) => {
      heat += h.value;
    });
    return [count, x, y, heat];
  };
  const check = () => {
    // Ages 1 to 15 are alive after a frame. A particle of age a sits at y = a / 4.
    assert.equal(world.query(Position, Velocity).length, 15 * born);
    assert.equal(world.query(Heat).length, 3 * (born / 2));
    let y = 0;
    world.query(R(Position)).each((position) => {
      y += position.y;
    });
    assert.equal(y, 0.25 * born * 120);
    return y;
  };
  return { frame, checksum, check, storage: () => [Heat.storage] };
}
