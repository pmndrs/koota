import { afterEach, expect, it, vi } from 'vitest';
import { compileWith } from './compile';

afterEach(() => vi.unstubAllEnvs());

const source = `
  import {system, trait, relation} from 'koota'
  export const Health=trait({value:10}), Burning=trait(), Clock=trait({now:3})
  export const Likes=relation(), Holds=relation({exclusive:true, store:{amount:1}})
  export const ask=system((world, entity, other)=>[
    world.has(entity), world.has((other)),
    world.has(entity, Health), world.has(entity, Burning), world.has(Clock), world.has(Burning),
    world.has(entity, Likes(other)), world.has(entity, Likes('*')), world.has(entity, Holds(other)),
    world.targetFor(entity, Likes)===other, world.targetFor(entity, Holds)===other,
    world.get(Clock).now, world.get(entity, Health)?.value, world.get(entity, Holds(other))?.amount,
  ])
  export const change=system((world, entity, other)=>{
    if (world.has(entity) && world.get(entity, Health).value > 5) world.add(entity, Likes(other))
    world.remove(entity, Holds(other))
  })
  export const byItself=system((world, entity, other)=>[
    entity.has(Health), entity.has(Burning), entity.has(Likes(other)), entity.has(Likes('*')),
    entity.has(Holds(other)), entity.targetFor(Likes)===other, entity.targetFor(Holds)===other,
  ])
`;

// Development checks are fixed when the core loads, so each mode loads a copy of its own.
it.each(['production', 'development'])('asks about entities as written in %s', async (mode) => {
  vi.stubEnv('NODE_ENV', mode);
  vi.resetModules();
  const core = await import('@koota/core');
  const isolated = await import('@koota/core/src/isolated');
  const compile = compileWith(core);
  const run = async (optimize: boolean, createWorld: () => ReturnType<typeof core.createWorld>) => {
    const app = await compile(source, undefined, optimize);
    const world = createWorld();
    world.add(app.Clock);
    const [a, b, c] = [world.spawn(app.Health), world.spawn(app.Burning), world.spawn(app.Health)];
    world.add(a, app.Holds(b, { amount: 4 }));
    const answers: unknown[] = [];
    const ask = () => {
      for (const [entity, other] of [
        [a, b],
        [c, a],
        [b, c],
      ]) {
        answers.push(app.ask(world, entity, other));
        if (createWorld === core.createWorld) answers.push(app.byItself(world, entity, other));
      }
    };
    ask();
    app.change(world, a, b);
    app.change(world, c, b);
    ask();
    world.add(a, app.Burning);
    ask();
    world.remove(a, app.Burning);
    ask();
    world.destroy(b);
    answers.push(world.has(b), app.ask(world, a, c), app.ask(world, c, a));
    world.destroy();
    return answers;
  };
  for (const createWorld of [core.createWorld, isolated.createWorld]) {
    const written = await run(false, createWorld);
    expect(written).toContainEqual(expect.arrayContaining([true, 3, 10, 4]));
    expect(await run(true, createWorld)).toEqual(written);
  }
});

it.each(['production', 'development'])('reads what a world holds as written in %s', async (mode) => {
  vi.stubEnv('NODE_ENV', mode);
  vi.resetModules();
  const core = await import('@koota/core');
  const isolated = await import('@koota/core/src/isolated');
  const compile = compileWith(core);
  const source = `
    import {trait, type World} from 'koota'
    export const Clock=trait(() => ({now:3})), Nodes=trait([{ref:0}])
    export const now=(world: World) => world.get(Clock)!.now
    export const count=(world: World) => world.get(Nodes)!.count
    export function tick(world: World) { world.get(Clock)!.now++; return world.get(Clock)!.now }
    export function later(world: World, by = world.get(Clock)!.now) {
      count(world)
      world.get(Clock)
      return world.get(Clock)!.now + by
    }
  `;
  const run = async (optimize: boolean, createWorld: () => ReturnType<typeof core.createWorld>) => {
    const app = await compile(source, undefined, optimize);
    const worlds = [createWorld(), createWorld()];
    const [world, other] = worlds;
    const answers: unknown[] = [];
    const ask = () => {
      for (const each of worlds) {
        try {
          answers.push([app.now(each), app.count(each), app.later(each)]);
        } catch {
          answers.push('nothing');
        }
      }
    };
    ask();
    world.add(app.Clock, app.Nodes);
    other.add(app.Clock({ now: 1 }), app.Nodes);
    ask();
    ask();
    // A change in place, a new record and a table that grows are all read.
    answers.push(app.tick(world));
    ask();
    world.set(app.Clock, { now: 9 });
    world.get(app.Nodes)!.resize(5);
    ask();
    // Nothing is read from a world that no longer holds the trait.
    world.remove(app.Clock);
    ask();
    world.reset();
    ask();
    world.add(app.Clock, app.Nodes);
    ask();
    for (const each of worlds) each.destroy();
    return answers;
  };
  for (const createWorld of [core.createWorld, isolated.createWorld]) {
    const written = await run(false, createWorld);
    expect(written).toEqual(expect.arrayContaining([[9, 5, 18], [1, 0, 2], 'nothing', [3, 0, 6]]));
    expect(await run(true, createWorld)).toEqual(written);
  }
});
