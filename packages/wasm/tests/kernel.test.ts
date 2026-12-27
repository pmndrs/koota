import fs from 'node:fs';
import * as koota from '@koota/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildKernel } from '../src/kernel/build.ts';
import {
  createAdded,
  createChanged,
  Self,
  loadCore,
  Not,
  Or,
  R,
  trait,
  type Core,
  type Entity,
} from '../src/kernel/index.ts';
import { createAddRemove, createNBody, type Api, type Simulation } from '../src/kernel/sims.ts';

let core: Core;
let api: Api;
/** The same engine written in TS, which the benches use as a control. */
let control: Core;
const expected = { addRemove: [0], nBody: [0] };

/** The API a scenario uses, which Koota and the core both offer. */
type Kit = {
  trait: (schema?: Record<string, number>) => any;
  createWorld: () => any;
  Not: (...traits: any[]) => any;
  Or: (...traits: any[]) => any;
};

/** Each returns plain data that must come out the same on Koota and on both engines. */
const scenarios: Record<string, (kit: Kit) => unknown> = {
  'matches an entity that holds any trait of an Or': ({ trait, createWorld, Or }) => {
    const [A, B, C] = [trait(), trait(), trait({ value: 0 })];
    const world = createWorld();
    const spawned = [world.spawn(A), world.spawn(B), world.spawn(C), world.spawn(A, B, C)];
    const names = (query: Iterable<any>) =>
      [...query].map((e) => spawned.indexOf(e)).sort((a, b) => a - b);
    const either = names(world.query(Or(A, B)));
    const both = names(world.query(C, Or(A, B)));
    spawned[0].remove(A);
    return [either, both, names(world.query(Or(A, B)))];
  },

  'keeps worlds apart': ({ trait, createWorld }) => {
    const [A, B] = [trait({ value: 1 }), trait()];
    const [first, second] = [createWorld(), createWorld()];
    const a = first.spawn(A({ value: 5 }));
    const b = second.spawn(B, A);
    first.spawn(B);
    const before = [
      a.has(A),
      a.has(B),
      b.get(A).value,
      first.query(B).length,
      second.query(B).length,
      first.entities.length,
      second.entities.length,
    ];
    second.destroy();
    return [before, a.isAlive(), b.isAlive(), a.get(A).value];
  },

  'tells subscribers of queries and of entities': ({ trait, createWorld, Not }) => {
    const [A, B] = [trait(), trait()];
    const world = createWorld();
    const log: string[] = [];
    world.onEnter([A, Not(B)], () => log.push('enter'));
    world.onExit([A, Not(B)], () => log.push('exit'));
    world.onEntitySpawn(() => log.push('spawn'));
    const stop = world.onEntityDestroy(() => log.push('destroy'));

    const entity = world.spawn(A);
    entity.add(B);
    entity.remove(B);
    entity.destroy();
    stop();
    world.spawn().destroy();
    return log;
  },
};

const expectedScenarios: Record<string, unknown> = {};

function run(simulation: Simulation, frames: number) {
  for (let i = 0; i < frames; i++) simulation.frame();
  return simulation.checksum();
}

beforeAll(async () => {
  // Koota runs first. Entities are numbers in both, and the core takes over their methods.
  expected.addRemove = run(createAddRemove(koota as unknown as Api, 3000, 7), 240);
  expected.nBody = run(createNBody(koota as unknown as Api, 300, 7), 20);
  for (const name in scenarios) expectedScenarios[name] = scenarios[name](koota as unknown as Kit);
  core = loadCore(fs.readFileSync(buildKernel()));
  api = { trait, createWorld: core.createWorld, createAdded, Not, Self };
  // The control engine as the benches run it, with its hot helpers spliced in by the build.
  const { createEngine } = await import('@koota/wasm/kernel/control');
  control = loadCore(createEngine);
}, 120_000);

describe('example simulations on the Rust core', () => {
  it('reaches the same world as Koota in add-remove, from TS and from Rust', () => {
    expect(expected.addRemove[0]).toBe(3000);
    expect(run(createAddRemove(api, 3000, 7), 240)).toEqual(expected.addRemove);

    core.exports.s_add_remove_init(3000, 7);
    for (let i = 0; i < 240; i++) core.exports.s_add_remove_frame();
    core.exports.s_add_remove_checksum();
    expect(core.values(4)).toEqual(expected.addRemove);
  });

  it('reaches the same world as Koota in n-body, from TS and from Rust', () => {
    expect(run(createNBody(api, 300, 7), 20)).toEqual(expected.nBody);

    core.exports.s_n_body_init(300, 7);
    for (let i = 0; i < 20; i++) core.exports.s_n_body_frame();
    core.exports.s_n_body_checksum();
    expect(core.values(4)).toEqual(expected.nBody);
  });

  it('reaches the same worlds on the control engine', () => {
    const controlApi = { trait, createWorld: control.createWorld, createAdded, Not, Self };
    expect(run(createAddRemove(controlApi, 3000, 7), 240)).toEqual(expected.addRemove);
    expect(run(createNBody(controlApi, 300, 7), 20)).toEqual(expected.nBody);
  });
});

describe.each([
  ['the Rust core', () => core],
  ['the control engine', () => control],
])("Koota's API on %s", (_name, engine) => {
  it.each(Object.keys(scenarios))('%s, as Koota does', (name) => {
    const { createWorld } = engine();
    const kit = { trait, createWorld, Not, Or };
    expect(scenarios[name](kit)).toEqual(expectedScenarios[name]);
  });

  const Position = trait({ x: 0, y: 0 });
  const Health = trait({ value: 100 });
  const Frozen = trait();

  it('stores values given on spawn and add, and defaults otherwise', () => {
    const world = engine().createWorld();
    const entity = world.spawn(Position({ x: 3 }), Frozen);
    entity.add(Health);

    expect(entity.get(Position)).toEqual({ x: 3, y: 0 });
    expect(entity.get(Health)).toEqual({ value: 100 });
    expect(entity.has(Frozen)).toBe(true);

    entity.set(Health, { value: 40 });
    entity.remove(Frozen);
    expect(entity.get(Health)).toEqual({ value: 40 });
    expect(entity.has(Frozen)).toBe(false);
  });

  it('writes through dense columns after moving and destroying bodies', () => {
    const Selected = trait().setStorage('sparse');
    const world = engine().createWorld();
    const query = world.query(Position);
    const bodies = [1, 2, 3, 4].map((x) => world.spawn(Position({ x })));
    bodies[0].add(Frozen);
    bodies[1].add(Selected);
    bodies[2].destroy();

    let visited = 0;
    for (const { table, archetype, offset } of query.tables()) {
      const position = table.columns;
      expect(offset).toBe(visited);
      for (let row = 0; row < table.count; row++) {
        position.y[row] = position.x[row] * 2;
        expect(archetype.entities[row].get(Position)?.y).toBe(position.y[row]);
        visited++;
      }
    }
    expect(visited).toBe(3);
    bodies[0].remove(Frozen);
    expect(query.tables()).toHaveLength(1);
    expect(bodies[0].get(Position)).toEqual({ x: 1, y: 2 });
    expect(world.query(Selected).toArray()).toEqual([bodies[1]]);
    expect(() => world.query(Position, Selected).tables()).toThrow(/whole tables/);
  });

  it('reads one entity at a time through a query', () => {
    const Charge = trait({ value: 0 }).setStorage('sparse');
    const world = engine().createWorld();
    const bodies = [1, 2].map((x) => world.spawn(Position({ x }), Charge({ value: x * 10 })));
    const positions = world.query(R(Position));
    const charges = world.query(R(Charge));

    expect(positions.get(bodies[1]).x).toBe(2);
    bodies[0].add(Frozen);
    expect(positions.get(bodies[0]).x).toBe(1);
    expect(charges.get(bodies[1]).value).toBe(20);
    expect(() => world.query(Position).get(bodies[0])).toThrow(/takes a query of one trait/);
  });

  it('keeps queries up to date, with Not', () => {
    const world = engine().createWorld();
    const moving = world.spawn(Position);
    const frozen = world.spawn(Position, Frozen);

    expect(world.query(Position, Not(Frozen)).toArray()).toEqual([moving]);
    frozen.remove(Frozen);
    expect(world.query(Position, Not(Frozen)).toArray()).toEqual([moving, frozen]);
    moving.destroy();
    expect(world.query(Position, Not(Frozen)).toArray()).toEqual([frozen]);
    expect(moving.isAlive()).toBe(false);
  });

  it('reads inputs alongside a writable trait and reports only the output change', () => {
    const world = engine().createWorld();
    const Velocity = trait({ x: 0.5 });
    const body = world.spawn(Position, Velocity, Health);
    world.spawn(Position, Velocity);
    const Changed = createChanged();
    world.query(Changed(Position));
    world.query(Changed(Velocity));

    const movers = world.query(Position, R(Velocity, Health));
    movers.each((position, velocity, health) => {
      if (health.value > 0) position.x += velocity.x;
    });
    expect(movers.toArray()).toEqual([body]);
    expect(body.get(Position)?.x).toBe(0.5);
    expect(world.query(Changed(Position)).toArray()).toEqual([body]);
    expect(world.query(Changed(Velocity)).toArray()).toEqual([]);
    expect(() =>
      movers.each((_, velocity) => {
        velocity.x = 1;
      })
    ).toThrow(TypeError);
  });

  it('walks with cursors and applies structural changes after the walk', () => {
    const world = engine().createWorld();
    const entities = [1, 2, 3].map((x) => world.spawn(Position({ x })));
    const spawned: Entity[] = [];

    world.query(Position, Self).each((position: { x: number }, entity: Entity) => {
      position.x *= 10;
      entity.add(Frozen);
      if (position.x === 10) entity.destroy();
      expect(entity.has(Frozen)).toBe(false);
      spawned.push(world.spawn(Position({ x: -1 })));
      expect(world.query(Position).length).toBe(3);
    });

    expect(spawned).toHaveLength(3);
    expect(entities[0].isAlive()).toBe(false);
    expect(entities[1].get(Position)).toEqual({ x: 20, y: 0 });
    expect(world.query(Position, Frozen).toArray()).toEqual([entities[1], entities[2]]);
    expect(world.query(Position).length).toBe(5);
  });

  it('reads an Added query once per batch', () => {
    const world = engine().createWorld();
    const Added = createAdded();
    const first = world.spawn(Position, Health);

    // A new tracking query starts with what already matches.
    expect(world.query(Added(Position, Health)).toArray()).toEqual([first]);
    expect(world.query(Added(Position, Health)).toArray()).toEqual([]);

    const partial = world.spawn(Position);
    expect(world.query(Added(Position, Health)).toArray()).toEqual([]);
    partial.add(Health);
    expect(world.query(Added(Position, Health)).toArray()).toEqual([partial]);
  });

  it('reports writes to Changed queries, from set and from a walk', () => {
    const world = engine().createWorld();
    const Changed = createChanged();
    const a = world.spawn(Position);
    const b = world.spawn(Position);
    world.query(Changed(Position));

    a.set(Position, { x: 1 });
    expect(world.query(Changed(Position)).toArray()).toEqual([a]);

    world.query(Position, Self).each((position: { x: number }, entity: Entity) => {
      // Writing the value a field already holds is not a change.
      position.x = entity === b ? 5 : 1;
    });
    expect(world.query(Changed(Position)).toArray()).toEqual([b]);
  });

  it('calls subscribers and applies what they change once the operation is done', () => {
    const world = engine().createWorld();
    const seen: string[] = [];
    world.onAdd(Position, (entity) => {
      seen.push(`add ${entity.has(Frozen)}`);
      entity.add(Frozen);
      seen.push(`queued ${entity.has(Frozen)}`);
    });
    const stop = world.onRemove(Frozen, () => seen.push('remove'));

    const entity = world.spawn(Position);
    expect(seen).toEqual(['add false', 'queued false']);
    expect(entity.has(Frozen)).toBe(true);

    entity.remove(Frozen);
    stop();
    entity.add(Frozen);
    entity.remove(Frozen);
    expect(seen).toEqual(['add false', 'queued false', 'remove']);
  });

  it('keeps world traits out of queries', () => {
    const world = engine().createWorld();
    world.add(Position({ x: 9 }));
    const entity = world.spawn(Position);

    expect(world.get(Position)).toEqual({ x: 9, y: 0 });
    world.set(Position, { y: 2 });
    expect(world.get(Position)).toEqual({ x: 9, y: 2 });
    expect(world.query(Position).toArray()).toEqual([entity]);
  });
});
