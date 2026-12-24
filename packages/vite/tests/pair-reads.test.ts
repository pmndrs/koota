import { expect, it, vi } from 'vitest';
import { compileWith } from './compile';

const traits = `
  import {relation} from 'koota'
  const make = () => ({ cost: 5, label: 'o' })
  export const Link=relation({store: {cost: 1, at: [1, 2, 3], label: 'a', list: () => [1]}})
  export const Owned=relation({exclusive: true, store: {cost: 2, at: [4, 5, 6], label: 'b', list: () => [2]}})
  export const Made=relation({store: make}), Held=relation({exclusive: true, store: () => ({cost: 6, label: 'h'})})
  export const Bare=relation(), Empty=relation({exclusive: true, store: {}})
  const options = {store: {cost: 7, label: 'c'}}
  export const Given=relation(options)
  const none = {exclusive: true}
  export const Unsure=relation(none)
`;
const relations = ['Link', 'Owned', 'Made', 'Held', 'Bare', 'Empty', 'Given', 'Unsure'];

// Each form is run as written and as compiled, for every relation, receiver and target below.
const forms = [
  'e.get(R(t))',
  'e.get(R(t)).cost',
  'e.get(R(t))?.cost',
  'e?.get(R(t)).cost',
  'e?.get(R(t))?.cost ?? 7',
  'e.get(R(t)).at',
  'e.get(R(t)).at[1]',
  'e.get(R(t))?.at[1]',
  'e.get(R(t)).at[3]',
  'e.get(R(t)).at?.map((x) => x * 2)',
  'e.get(R(t)).label',
  'e.get(R(t)).list',
  'e.get(R(t)).missing',
  'e.get(R(t)).toString()',
  '(e.get(R(t)).cost = 3)',
  '!e.get(R(t))',
  '[e.get(R(t)) === e.get(R(t)), e.get(R(t))?.at === e.get(R(t))?.at]',
  'e.get(R(box.t)).cost',
  'e?.get(R(box.t))?.cost',
  'e.get(R(box.in.t)).cost',
  '[e.get(R(next())).cost, calls]',
  '[e.get(R(t, {cost: next()})).cost, calls]',
  'e.get(R(t), {at: [0, 0, 0]})',
];
const bodies = [
  ...forms.map((form) => `return ${form}`),
  'const { cost, label } = e.get(R(t)); return [cost, label]',
  'const { cost, at: [x, , z] } = e.get(R(t)); return cost + x + z',
  'const { cost, ...rest } = e.get(R(t)); return rest',
  'const pair = e.get(R(t)); if (!pair) return 0; return [pair.cost, pair.label]',
  'const pair = e.get(R(t)); pair.cost += 1; return [pair.cost, e.get(R(t)).cost]',
  'const pair = e.get(R(t)); pair.at[0]++; return [pair.at, e.get(R(t)).at]',
];

it.each(['production', 'development'])('reads what the code uses of a pair in %s', async (mode) => {
  vi.stubEnv('NODE_ENV', mode);
  vi.resetModules();
  const core = await import('@koota/core');
  const reads = relations.flatMap((relation) =>
    bodies.map(
      (body, i) => `export function ${relation}${i}(e, t) {
        let calls = 0
        const next = () => { calls++; return t }, box = {t, in: {t}}
        ${body.replace(/\bR\(/g, relation + '(')}
      }`
    )
  );
  const source = `
    import {${relations}} from './traits'
    export {${relations}}
    ${reads.join('\n')}
  `;
  const run = async (optimize: boolean) => {
    const { app, code } = await compileWith(core)(source, traits, optimize);
    // A relation that is known to store nothing keeps the code as written.
    const compiled = relations.filter((name) => code.includes(`createPairReader(${name},`));
    expect(compiled).toEqual(
      optimize ? relations.filter((name) => name !== 'Bare' && name !== 'Empty') : []
    );
    const world = core.createWorld();
    const far = core.createWorld();
    const attempt = (read: (e: unknown, t: unknown) => unknown, e: unknown, t: unknown) => {
      try {
        return structuredClone(read(e, t));
      } catch (error) {
        // V8 quotes the code in a TypeError. The entities that Koota names differ between runs.
        if (error instanceof TypeError) return 'TypeError';
        return (error as Error).message.replace(/\d+/g, '#');
      }
    };
    return relations.map((relation) => {
      const R = app[relation];
      return bodies.map((_, i) => {
        const targets = Array.from({ length: 3 }, () => world.spawn());
        const full = world.spawn();
        const values = { cost: 8, label: 'full' };
        targets.forEach((target, k) => full.add(R(target, { ...values, cost: 10 + k })));
        // Another entity of the world, one of a world without the relation and a receiver of the app.
        const others = [world.spawn(), far.spawn(), { get: (pair: unknown) => pair && values }];
        return [full, ...others, undefined, null].flatMap((e) =>
          [...targets, full, '*', undefined, 1.5].map((t) => attempt(app[relation + i], e, t))
        );
      });
    });
  };
  const [written, compiled] = [await run(false), await run(true)];
  relations.forEach((relation, r) =>
    bodies.forEach((body, i) => expect(compiled[r][i], `${relation}: ${body}`).toEqual(written[r][i]))
  );
});

it('finds each pair as targets come and go', async () => {
  const core = await import('@koota/core');
  const { app, code } = await compileWith(core)(`
    import {relation} from 'koota'
    export const Link=relation({store: {cost: 0}}), Owned=relation({exclusive: true, store: {cost: 0}})
    export const cost=(e, t)=>e.get(Link(t))?.cost
    export const record=(e, t)=>e.get(Link(t))
    export const owned=(e, t)=>e.get(Owned(t))?.cost
  `);
  expect(code.match(/createPairReader\(/g)).toHaveLength(3);
  const worlds = [core.createWorld(), core.createWorld()];
  const graphs = worlds.map((world) => ({
    source: world.spawn(),
    targets: Array.from({ length: 200 }, () => world.spawn()),
    held: new Map<number, number>(),
  }));
  const check = (graph: (typeof graphs)[number]) => {
    for (const target of graph.targets) {
      const cost = graph.held.get(target);
      expect(app.cost(graph.source, target)).toBe(cost);
      expect(app.record(graph.source, target)).toEqual(cost === undefined ? cost : { cost });
    }
  };
  // The lists grow past the length where the search changes, and shrink again.
  for (let i = 0; i < 200; i++) {
    graphs.forEach(({ source, targets, held }, w) => {
      source.add(app.Link(targets[i], { cost: i * 2 + w }));
      held.set(targets[i], i * 2 + w);
      source.add(app.Owned(targets[i], { cost: i + w }));
      expect(app.owned(source, targets[i])).toBe(i + w);
      if (i > 0) expect(app.owned(source, targets[i - 1])).toBeUndefined();
    });
    if (i % 20 === 0 || (i > 60 && i < 70)) graphs.forEach(check);
  }
  for (let i = 0; i < 190; i++) {
    for (const { source, targets, held } of graphs) {
      const target = targets[(i * 7) % 200];
      if (i % 2) source.remove(app.Link(target));
      else target.destroy();
      held.delete(target);
    }
    if (i % 10 === 0 || i > 130) graphs.forEach(check);
  }
  worlds[0].destroy();
  check(graphs[1]);
  worlds[1].destroy();
});

it('makes no pair for a target that is a name or a field', async () => {
  const core = await import('@koota/core');
  const source = `
    import {relation, system, trait} from 'koota'
    export const Link=relation({store: {cost: 1}}), Step=trait({from: 0, to: 0})
    export const name=(e, t)=>e.get(Link(t)).cost
    export const field=(e, edge)=>e.get(Link(edge.to)).cost
    export const walked=system((world)=>{
      let total = 0
      world.query(Step).each((step)=>{ total += step.from.get(Link(step.to)).cost })
      return total
    })
    export const called=(e, next)=>e.get(Link(next())).cost
    export const skipped=(e, edge)=>e?.get(Link(edge.to))?.cost
    export const item=(e, list, next)=>e.get(Link(list[next()])).cost
  `;
  for (const optimize of [false, true]) {
    const { app, code } = await compileWith(core)(source, undefined, optimize);
    // The walk names its read twice, once in the loop over columns.
    const readers = new Set(code.match(/__koota\d+ = \S*createPairReader\(/g));
    expect(readers.size).toBe(optimize ? 1 : 0);
    const world = core.createWorld();
    const target = world.spawn();
    const from = world.spawn(app.Link(target, { cost: 4 }));
    for (let i = 0; i < 3; i++) world.spawn(app.Step({ from, to: target }));
    expect(app.name(from, target)).toBe(4);
    expect(app.field(from, { to: target })).toBe(4);
    expect(app.walked(world)).toBe(12);
    expect(app.called(from, () => target)).toBe(4);
    expect(app.item(from, [target], () => 0)).toBe(4);
    // A ?. skips the target along with the call, and a receiver that is missing throws first.
    expect(app.skipped(undefined, undefined)).toBeUndefined();
    const next = vi.fn(() => target);
    expect(() => app.called(undefined, next)).toThrow(TypeError);
    expect(() => app.item(undefined, [target], next)).toThrow(TypeError);
    expect(next).not.toHaveBeenCalled();
    world.destroy();
  }
});

it('leaves a read of a pair as written where it can run before its reader is made', async () => {
  const core = await import('@koota/core');
  const files = {
    'traits.ts': `
      import {relation} from 'koota'
      export const Link=relation({store: {cost: 3}})
    `,
    // The cycle calls the function before systems.ts has run.
    'early.ts': `
      import {createWorld} from 'koota'
      import {Link} from './traits'
      import {costOf} from './systems'
      const world=createWorld(), target=world.spawn(), source=world.spawn(Link(target))
      export const early=costOf(source, target)
      world.destroy()
    `,
  };
  const source = `
    import {createWorld, relation} from 'koota'
    import {Link} from './traits'
    import {early} from './early'
    export function costOf(e, t) { return e.get(Link(t)).cost }
    const Local=relation({store: {cost: 4}}), world=createWorld(), target=world.spawn(),
      cost=world.spawn(Local(target)).get(Local(target)).cost
    world.destroy()
    export const result=[early, cost]
  `;
  for (const optimize of [false, true]) {
    const { app } = await compileWith(core)(source, files, optimize);
    expect(app.result).toEqual([3, 4]);
  }
});

it('checks the source in development and reads without get', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.resetModules();
  const core = await import('@koota/core');
  const source = `
    import {relation} from 'koota'
    export const Link=relation({store: {cost: 5}})
    export const read=(e, t)=>e.get(Link(t))?.cost
  `;
  for (const optimize of [false, true]) {
    const { app } = await compileWith(core)(source, undefined, optimize);
    const world = core.createWorld();
    const target = world.spawn();
    const entity = world.spawn(app.Link(target));
    const get = vi.spyOn(Number.prototype as unknown as { get(): unknown }, 'get');
    expect(app.read(entity, target)).toBe(5);
    expect(app.read(target, entity)).toBeUndefined();
    expect(get).toHaveBeenCalledTimes(optimize ? 0 : 2);
    get.mockRestore();
    entity.destroy();
    expect(() => app.read(entity, target)).toThrow('ENTITY_ALIVE');
    world.destroy();
    expect(() => app.read(target, target)).toThrow('ENTITY_ALIVE');
  }
});
