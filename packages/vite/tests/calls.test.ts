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
    const { app } = await compile(source, undefined, optimize);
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
    // Burning comes and goes until it leaves the tables, and is told the same throughout.
    for (let i = 0; i < 200; i++) {
      world.add(a, app.Burning);
      expect(app.ask(world, a, b)[3]).toBe(true);
      world.remove(a, app.Burning);
      expect(app.ask(world, a, b)[3]).toBe(false);
    }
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

it('compiles a helper that takes the World after other parameters', async () => {
  const core = await import('@koota/core');
  const source = `
    import {trait, type World} from 'koota'
    export const Clock=trait({now:3})
    export function read(out: number[], world: World) { out.push(world.get(Clock)!.now) }
  `;
  for (const optimize of [false, true]) {
    const { app, code } = await compileWith(core)(source, undefined, optimize);
    expect(code.includes('createEntityReader(Clock')).toBe(optimize);
    const world = core.createWorld();
    world.add(app.Clock);
    const out: number[] = [];
    app.read(out, world);
    expect(out).toEqual([3]);
    world.destroy();
  }
});
