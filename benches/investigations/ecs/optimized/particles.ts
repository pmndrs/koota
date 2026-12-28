import { createActions, createWorld, R, Self, system, trait, type Entity } from 'koota';
import { COUNT } from '../../../size';

/**
 * The frame of scenarios/particles with its spawn in an action, where the Vite plugin finds it.
 * The rest is the same code, so the difference is what the plugin made of the spawn.
 */
const Position = trait({ x: 0, y: 0 });
const Velocity = trait({ x: 0.5, y: 0.25 });
const Age = trait({ frames: 0 });
const Heat = trait({ value: 0 });

const particleActions = createActions((world) => ({
  emit: (x: number) => world.spawn(Position({ x }), Velocity, Age),
}));

const read = system((world) => {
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
});

export function createScenario() {
  const world = createWorld();
  const born = COUNT / 32;
  const { emit } = particleActions(world);

  function cool(heat: { value: number }, entity: Entity) {
    if (--heat.value === 0) entity.remove(Heat);
  }

  const moving = world.query(Position, R(Velocity));
  const burning = world.query(Heat, Self);
  const aging = world.query(Age);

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
    for (let i = 0; i < newborn.length; i += 2) newborn[i].add(Heat({ value: 4 }));
    for (let i = 0; i < born; i++) newborn[i] = emit(i + 0.5);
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

  return { frame, checksum: () => read(world), check: () => {}, storage: () => [Heat.storage] };
}
