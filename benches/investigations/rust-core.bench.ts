// Koota's TS engine against a lean core in Rust, on hot paths that are complete on both sides:
// queries stay up to date, Added batches are collected, walks defer structural changes.
//
//   koota                     the TS engine, as the baseline
//   rust core                 the same TS code on Koota's API over the Rust core
//   ts control                the same TS code and binding over the core's engine written in TS
//   rust core, rust systems   the simulation's systems written in Rust
//
// Koota to the control is what the lean design buys. The control to the Rust core is what the
// language buys.
//
// Values are fractions on purpose. Koota keeps whole numbers in small integer arrays, which a
// real simulation leaves on its first write.
//
// Build the core first: pnpm --filter @koota/wasm kernel

import fs from 'node:fs';
import { bench, group } from '@pmndrs/labs';
import * as koota from 'koota';
import { createAdded, loadCore, Not, Self, trait } from '@koota/wasm/kernel';
import { createEngine } from '@koota/wasm/kernel/control';
import { createAddRemove, createNBody, type Api, type Simulation } from '@koota/wasm/kernel/sims';

const bytes = new Uint8Array(
  fs.readFileSync(new URL('../../packages/wasm/.kernel/kernel.wasm', import.meta.url))
);

const kootaApi = koota as unknown as Api;

/** The core takes over the entity methods, so a process runs one engine or the other. */
function coreApi(): Api {
  return { trait, createWorld: loadCore(bytes).createWorld, createAdded, Not, Self };
}

function controlApi(): Api {
  return { trait, createWorld: loadCore(createEngine).createWorld, createAdded, Not, Self };
}

const COUNT = 10_000;

function simulation(
  name: string,
  create: (api: Api) => Simulation,
  rust: (core: ReturnType<typeof loadCore>) => () => void,
  warmup: number
) {
  group(`${name} @investigation @sim`, () => {
    bench('koota', { baseline: true }, function* () {
      const sim = create(kootaApi);
      for (let i = 0; i < warmup; i++) sim.frame();
      yield { step: () => sim.frame(), snapshot: () => sim.checksum()[0] };
    });

    bench('rust core', function* () {
      const sim = create(coreApi());
      for (let i = 0; i < warmup; i++) sim.frame();
      yield { step: () => sim.frame(), snapshot: () => sim.checksum()[0] };
    });

    bench('ts control', function* () {
      const sim = create(controlApi());
      for (let i = 0; i < warmup; i++) sim.frame();
      yield { step: () => sim.frame(), snapshot: () => sim.checksum()[0] };
    });

    bench('rust core, rust systems', function* () {
      const frame = rust(loadCore(bytes));
      for (let i = 0; i < warmup; i++) frame();
      yield { step: frame };
    });
  });
}

simulation(
  'add-remove, 40k bodies, sparse tags, one frame',
  (api) => createAddRemove(api, 40_000, 7),
  (core) => {
    core.exports.s_add_remove_init(40_000, 7);
    return core.exports.s_add_remove_frame;
  },
  400
);

simulation(
  'n-body, 1k bodies, one frame',
  (api) => createNBody(api, 1000, 7),
  (core) => {
    core.exports.s_n_body_init(1000, 7);
    return core.exports.s_n_body_frame;
  },
  10
);

/** One hot path on both engines, from the same source. */
function path(name: string, create: (api: Api) => () => unknown) {
  group(`${name} @investigation @path`, () => {
    bench('koota', { baseline: true }, function* () {
      yield { step: create(kootaApi) };
    });

    bench('rust core', function* () {
      yield { step: create(coreApi()) };
    });

    bench('ts control', function* () {
      yield { step: create(controlApi()) };
    });
  });
}

function body(api: Api) {
  return [
    api.trait({ x: 0, y: 0, z: 0 }),
    api.trait({ x: 0, y: 0 }),
    api.trait({ value: 0 }),
    api.trait({ radius: 0 }),
    api.trait({ r: 0, g: 0, b: 0, a: 0 }),
  ];
}

path('spawn with 5 traits then destroy, 10k', (api) => {
  const [A, B, C, D, E] = body(api);
  const world = api.createWorld();
  world.query(A, B);
  world.query(A, B, C, D, E);
  const entities: any[] = new Array(COUNT);
  return () => {
    for (let i = 0; i < COUNT; i++) entities[i] = world.spawn(A, B, C, D, E);
    for (let i = 0; i < COUNT; i++) entities[i].destroy();
  };
});

path('spawn with values then destroy, 10k', (api) => {
  const [A, B] = body(api);
  const world = api.createWorld();
  world.query(A, B);
  const entities: any[] = new Array(COUNT);
  return () => {
    for (let i = 0; i < COUNT; i++)
      entities[i] = world.spawn(A({ x: i + 0.5, y: 1.5, z: 2.5 }), B({ x: 3.5 }));
    for (let i = 0; i < COUNT; i++) entities[i].destroy();
  };
});

path('add then remove a tag, 10k', (api) => {
  const [A] = body(api);
  const Tag = api.trait();
  const world = api.createWorld();
  world.query(A, Tag);
  const entities = Array.from({ length: COUNT }, () => world.spawn(A));
  return () => {
    for (let i = 0; i < COUNT; i++) {
      entities[i].add(Tag);
      entities[i].remove(Tag);
    }
  };
});

path('has, 10k', (api) => {
  const Tag = api.trait();
  const world = api.createWorld();
  const entities = Array.from({ length: COUNT }, (_, i) =>
    i % 2 ? world.spawn(Tag) : world.spawn()
  );
  return () => {
    let held = 0;
    for (let i = 0; i < COUNT; i++) if (entities[i].has(Tag)) held++;
    return held;
  };
});

path('get, 10k', (api) => {
  const [A] = body(api);
  const world = api.createWorld();
  const entities = Array.from({ length: COUNT }, (_, i) =>
    world.spawn(A({ x: i + 0.5, y: 1.5, z: 2.5 }))
  );
  return () => {
    let sum = 0;
    for (let i = 0; i < COUNT; i++) sum += entities[i].get(A).x;
    return sum;
  };
});

path('set, 10k', (api) => {
  const [A] = body(api);
  const world = api.createWorld();
  const entities = Array.from({ length: COUNT }, () => world.spawn(A));
  let turn = 0;
  return () => {
    turn++;
    for (let i = 0; i < COUNT; i++) entities[i].set(A, { x: i + turn + 0.5 });
  };
});

path('each over 2 traits, 10k', (api) => {
  const [A, B] = body(api);
  const world = api.createWorld();
  for (let i = 0; i < COUNT; i++) world.spawn(A({ x: 0.5 }), B({ x: 1.5, y: 2.5 }));
  return () => {
    world.query(A, B).each((position: any, velocity: any) => {
      position.x += velocity.x;
      position.y += velocity.y;
    });
  };
});

path('spawn 1k, read them from an Added query, destroy them', (api) => {
  const [A, B] = body(api);
  const Added = api.createAdded();
  const world = api.createWorld();
  world.query(Added(A, B));
  const entities: any[] = new Array(1000);
  return () => {
    for (let i = 0; i < 1000; i++) entities[i] = world.spawn(A, B);
    let seen = 0;
    world.query(Added(A, B)).each((position: any) => {
      position.x = 1.5;
      seen++;
    });
    for (let i = 0; i < 1000; i++) entities[i].destroy();
    return seen;
  };
});

path('replace every entity inside a walk, 10k', (api) => {
  const [A, B] = body(api);
  const world = api.createWorld();
  for (let i = 0; i < COUNT; i++) world.spawn(A, B);
  return () => {
    world.query(A, B, api.Self).each((_position: any, _velocity: any, entity: any) => {
      entity.destroy();
      world.spawn(A, B);
    });
  };
});
