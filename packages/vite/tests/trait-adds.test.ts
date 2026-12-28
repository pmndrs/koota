import { expect, it, vi } from 'vitest';
import { compileWith } from './compile';

const traits = `
  import { f32, machine, trait } from 'koota'
  export const Heat = trait({ value: 1, decay: 2 }).setStorage('sparse')
  export const Glow = trait({ power: f32(0.5), hue: f32(3) }).setStorage('sparse')
  export const Path = trait({ point: [0, 0], cost: 0 }).setStorage('sparse')
  export const Mesh = trait({ id: 0, list: () => [] }).setStorage('sparse')
  export const Armor = trait({ value: 0 })
  export const Idle = trait({ since: 0 })
  export const Run = trait({ speed: 1 })
  export const Motion = machine({ states: { Idle, Run }, initial: Idle })
`;
const source = `
  import { trait } from 'koota'
  import { Heat, Glow, Path, Mesh, Armor, Idle, Run, Motion } from './traits'
  export { Heat, Glow, Path, Mesh, Armor, Idle, Run, Motion }
  export const heat = (entity, value) => entity.add(Heat({ value }))
  export const heatAll = (entity, note) => entity.add(Heat({ decay: note('decay'), value: note('value') }))
  export const heatFirst = (entity, other) => (entity ?? other).add(Heat({ value: (0, 8) }))
  export const glow = (entity, power) => entity.add(Glow({ power }))
  export const path = (entity, cost) => entity.add(Path({ cost, point: [cost, cost] }))
  export const mesh = (entity, id) => entity.add(Mesh({ id }))
  export const armor = (entity, value) => entity.add(Armor({ value }))
  export const run = (entity, speed) => entity.add(Run({ speed }))
  export const idle = (entity, since) => entity.add(Idle({ since }))
  export const copy = (entity, from) => entity.add(Heat({ value: from.get(Heat).value + 1 }))
  export const spawned = (world) => world.spawn(Armor({ value: 4 })).add(Heat({ value: 5 }))
`;

it.each(['production', 'development'])('adds traits with values in %s', async (mode) => {
  vi.stubEnv('NODE_ENV', mode);
  vi.resetModules();
  const core = await import('@koota/core');
  const play = async (optimize: boolean) => {
    const { app, code } = await compileWith(core)(source, traits, optimize);
    const world = core.createWorld();
    const { Heat, Glow, Path, Mesh, Armor, Idle, Run, Motion } = app;
    const log: unknown[] = [];
    // The second game starts in the same world after a reset.
    for (let game = 0; game < 2; game++) {
      const [a, b, c] = [world.spawn(), world.spawn(), world.spawn()];
      const read = () =>
        [a, b, c].map((entity) =>
          [Heat, Glow, Path, Mesh, Armor].map((trait) =>
            entity.has(trait) ? structuredClone(entity.get(trait)) : null
          )
        );
      for (const entity of [a, b]) app.heat(entity, 5);
      // An entity that holds the trait keeps its value.
      app.heat(a, 6);
      app.heatAll(c, (name: string) => (log.push(name), name.length));
      log.push(read());
      for (const entity of [a, b, c]) entity.remove(Heat);
      app.heatFirst(undefined, a);
      app.copy(b, a);
      app.glow(a, 0.25);
      app.glow(b, '7');
      app.path(a, 9);
      app.mesh(b, 3);
      app.armor(b, 2);
      app.heat(c, undefined);
      app.spawned(world);
      log.push(read(), world.query(Heat).length);

      // A value that changes the world as a column takes it finds the world deferred.
      app.glow(c, {
        valueOf() {
          c.destroy();
          log.push(c.isAlive());
          return 4;
        },
      });
      log.push(c.isAlive());

      // An add inside a walk waits for its end.
      const hot = world.query(Heat);
      const d = world.spawn(Armor);
      hot.each(() => {
        app.heat(d, 11);
        log.push(d.has(Heat));
      });
      log.push(d.get(Heat));

      // Adding a state of a machine leaves the state before it.
      const states = () => [Idle, Run, Motion].map((trait) => d.has(trait) && (d.get(trait) ?? true));
      app.run(d, 5);
      log.push(states());
      app.idle(d, 2);
      log.push(states());

      // The same calls once a query and hooks follow the trait.
      d.remove(Heat);
      const stop = world.onAdd(Heat, (entity) => log.push(['added', entity === d, entity.get(Heat)]));
      const leave = world.onEnter([Heat, Armor], (entity) => log.push(['entered', entity === d]));
      app.heat(d, 12);
      log.push(world.query(Heat, Armor).has(d));
      stop();
      leave();
      world.reset();
    }
    expect(() => app.heat(undefined, 1)).toThrow();
    expect(app.heat({ add: (config: unknown[]) => config[1] }, 7)).toEqual({ value: 7 });
    world.destroy();
    return { code, log };
  };
  const written = await play(false);
  const compiled = await play(true);
  expect(compiled.code.match(/createTraitAdder\(/g)).toHaveLength(8);
  expect(compiled.log).toEqual(written.log);
});
