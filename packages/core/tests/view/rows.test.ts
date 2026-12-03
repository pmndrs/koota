import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorld, trait, type Entity } from '../../src';
import { members } from '../utils/members';

describe('Query rows', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it('hands eachRow the columns of table traits and a row that indexes them', () => {
    const Position = trait({ x: 0 }).setStorage('table');
    const Velocity = trait({ x: 2 }).setStorage('table');
    const entities = Array.from({ length: 50 }, (_, i) => world.spawn(Position({ x: i }), Velocity));
    world.spawn(Position);
    const changed = vi.fn();
    world.onChange(Position, changed);

    let rows = 0;
    world.query(Position, Velocity).eachRow((position, velocity, row) => {
      position.x[row] += velocity.x[row];
      rows++;
    });

    expect(rows).toBe(50);
    expect(entities.map((entity) => entity.get(Position)!.x)).toEqual(entities.map((_, i) => i + 2));
    expect(changed).not.toHaveBeenCalled();
  });

  it('walks traits stored by entity id with eachRow', () => {
    const Position = trait({ x: 0 }).setStorage('sparse');
    const Velocity = trait({ x: 2 }).setStorage('sparse');
    const entities = Array.from({ length: 2050 }, (_, i) =>
      i % 3 === 0 ? world.spawn(Position({ x: i }), Velocity) : world.spawn()
    ).filter((entity) => entity.has(Position));

    world.query(Position, Velocity).eachRow((position, velocity, row) => {
      position.x[row] += velocity.x[row];
    });

    expect(entities.map((entity) => entity.get(Position)!.x)).toEqual(
      entities.map((_, i) => i * 3 + 2)
    );
  });

  it('visits only the rows a sparse tag picks out', () => {
    const Position = trait({ x: 0 }).setStorage('table');
    const Active = trait().setStorage('sparse');
    const entities = Array.from({ length: 90 }, (_, i) => {
      const entity = world.spawn(Position);
      if (i % 3 === 0) entity.add(Active);
      return entity;
    });

    world.query(Position, Active).eachRow((position, row) => {
      position.x[row] = 1;
    });

    expect(entities.map((entity) => entity.get(Position)!.x)).toEqual(
      entities.map((_, i) => (i % 3 === 0 ? 1 : 0))
    );
  });

  it('holds changes to what entities hold until an eachRow walk ends', () => {
    const Position = trait({ x: 0 }).setStorage('table');
    const entities = Array.from({ length: 10 }, () => world.spawn(Position));

    let rows = 0;
    world.query(Position).eachRow(() => {
      if (rows++ === 0) {
        entities[5].remove(Position);
        world.spawn(Position);
      }
    });

    expect(rows).toBe(10);
    expect(entities[5].has(Position)).toBe(false);
    expect(world.query(Position).length).toBe(10);
  });

  it('refuses columns that do not share a row', () => {
    const Position = trait({ x: 0 }).setStorage('table');
    const Heat = trait({ value: 0 }).setStorage('sparse');
    world.spawn(Position, Heat);

    expect(() => world.query(Position, Heat).eachRow(() => {})).toThrow(/same storage/);
    expect(() => world.query(Position, Heat).runs()).toThrow(/same storage/);
  });

  it('gives runs whose rows cover every entity of the query once', () => {
    const Position = trait({ x: 0 }).setStorage('table');
    const Active = trait().setStorage('sparse');
    const entities = Array.from({ length: 100 }, (_, i) => {
      const entity = world.spawn(Position({ x: i }));
      if (i % 4 !== 0) entity.add(Active);
      return entity;
    }).filter((entity) => entity.has(Active));

    const visited: Entity[] = [];
    for (const {
      columns: [position],
      start,
      end,
      entities: rowEntities,
    } of world.query(Position, Active).runs()) {
      for (let row = start; row < end; row++) {
        position.x[row] = -1;
        visited.push(rowEntities[row]);
      }
    }

    expect(members(visited)).toEqual(members(entities));
    expect(entities.every((entity) => entity.get(Position)!.x === -1)).toBe(true);
  });
});
