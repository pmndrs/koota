import { expect, it, vi } from 'vitest';
import { compileWith } from './compile';

// Development checks are fixed when the core loads, so each mode loads a copy of its own.
it.each(['production', 'development'])('reads fields of any entity in %s', async (mode) => {
  vi.stubEnv('NODE_ENV', mode);
  vi.resetModules();
  const core = await import('@koota/core');
  const compile = compileWith(core);
  const source = `
    import {system, trait, R, Self} from 'koota'
    export const Stats=trait({attack:5, defense:0}), Shield=trait({block:2}), Target=trait({id:0})
    export const Clock=trait({now:3})
    export const hit=system((world, attacker, target)=>
      attacker.get(Stats).attack - target.get(Stats).defense - (target.get(Shield)?.block ?? 0))
    export const block=system((world, entity)=>entity.get(Shield).block)
    export const aim=system((world, out)=>{
      world.query(R(Target), Self).each((target, entity)=>{
        out.push(target.id.get(Stats).attack, entity.get(Target).id)
      })
    })
    export const other=system((world, map, maybe)=>[map.get(Stats).attack, maybe?.get(Stats).attack])
    export const now=system((world)=>world.get(Clock).now)
    export const keep=system((world, entity)=>{ const kept = entity.get(Stats); entity.set(Stats, {attack: 6}); return [kept, kept.attack] })
    export const write=system((world, entity)=>{ entity.get(Stats).attack = 9; return entity.get(Stats).attack })
  `;
  for (const optimize of [false, true]) {
    const app = await compile(source, undefined, optimize);
    const world = core.createWorld();
    world.add(app.Clock);
    const attacker = world.spawn(app.Stats({ attack: 8 }));
    const target = world.spawn(app.Stats({ defense: 1 }), app.Target({ id: attacker }));
    expect(app.hit(world, attacker, target)).toBe(7);
    expect(() => app.block(world, target)).toThrow(TypeError);
    for (let i = 0; i < 3; i++) {
      target.add(app.Shield({ block: i }));
      expect(app.hit(world, attacker, target)).toBe(7 - i);
      expect(app.block(world, target)).toBe(i);
      target.remove(app.Shield);
      expect(app.hit(world, attacker, target)).toBe(7);
    }
    const out: number[] = [];
    app.aim(world, out);
    expect(out).toEqual([8, attacker]);
    expect(app.other(world, new Map([[app.Stats, { attack: 4 }]]), undefined)).toEqual([
      4,
      undefined,
    ]);
    expect(app.now(world)).toBe(3);
    expect(app.write(world, target)).toBe(5);
    // A record that is kept stays a record, with the values it had when it was read.
    expect(app.keep(world, target)).toEqual([{ attack: 5, defense: 1 }, 5]);
    world.destroy();
  }
});

// Each form is run as written and as compiled, for every kind of receiver below.
const forms = [
  'e.get(Body)',
  'e.get(Body).mass',
  'e.get(Body)?.mass',
  'e?.get(Body).mass',
  'e?.get(Body)?.mass ?? 7',
  'e.get(Body).position',
  'e.get(Body).position[1]',
  'e.get(Body)?.position[1]',
  'e.get(Body)?.position.length',
  'e?.get(Body).position[1]',
  'e.get(Body).position[3]',
  'e.get(Body).position[i]',
  '[...e.get(Body).position]',
  'e.get(Body).position.map((x) => x * 2)',
  'e.get(Body).toString()',
  'e.get(Body).mass.toFixed(1)',
  '(e.get(Body)).mass',
  'e.get(Body).label',
  'e.get(Body).list',
  'e.get(Body).missing',
  '(e.get(Body).mass = 3)',
  'e.get(Body).mass++',
  'delete e.get(Body).mass',
  '!e.get(Body)',
  'e.get(Point)',
  'e.get(Point).x',
  'e.get(Point).length()',
  'e.get(Point)?.x',
  'e.get(Marked)',
  'e.get(Small).at',
  'e.get(Body, {})',
];
const bodies = [
  ...forms.map((form) => `return ${form}`),
  'const { mass, position } = e.get(Body); return [mass, position]',
  'const { mass: m, label = 2 } = e.get(Body); return [m, label]',
  'const { position: [x, , z] } = e.get(Body); return x + z',
  'const { mass, ...rest } = e.get(Body); return rest',
  'const { mass, missing } = e.get(Body); return [mass, missing]',
  'const {} = e.get(Body); return 1',
  'const [x, y] = e.get(Body).position; return x - y',
  'const body = e.get(Body); return body.mass + body.position[0]',
  'const body = e.get(Body); if (!body) return 0; return body.mass',
  'const body = e?.get(Body); return body === undefined ? 0 : body && body.mass',
  'const body = e.get(Body); body.mass += 1; body.position[0]++; return [body.mass, body.position]',
  'const body = e.get(Body); const kept = body; return [kept, body.mass]',
  'const body = e.get(Body); return Object.keys(body)',
  'const body = e.get(Body); return body.list.concat(body.mass)',
  'const body = e.get(Body); return body.toString() + body.mass',
  'let body = e.get(Body); const { mass } = body; body = { mass: 1 }; return mass + body.mass',
  'const body = e.get(Body); const read = () => body.mass; change(e); return [read(), e.get(Body).mass]',
  'const point = e.get(Point); point.x = 5; return e.get(Point).x',
  'let sum = 0; for (const x of e.get(Body).position) sum += x; return sum',
];

it.each(['production', 'development'])('reads what the code uses in %s', async (mode) => {
  vi.stubEnv('NODE_ENV', mode);
  vi.resetModules();
  const core = await import('@koota/core');
  const traits = `
    import {trait, f32} from 'koota'
    class Vector { x = 1; length() { return Math.abs(this.x) } }
    export const Body=trait({mass:2, position:[1, 2, 3] as const, label:'a', list:()=>[1]})
    export const Point=trait(()=>new Vector()), Small=trait({at:f32([1, 2]), size:f32(4)}), Marked=trait()
  `;
  const source = `
    import {Body, Point, Small, Marked} from './traits'
    export {Body, Point, Small, Marked}
    const change = (e) => e.set(Body, {mass: 40})
    ${bodies.map((body, i) => `export function read${i}(e, i) { ${body} }`).join('\n')}
  `;
  const compile = compileWith(core);
  const run = async (optimize: boolean) => {
    const app = await compile(source, traits, optimize);
    const world = core.createWorld();
    const attempt = (read: (e: unknown, i: number) => unknown, e: unknown) => {
      try {
        return structuredClone(read(e, 1));
      } catch (error) {
        return (error as Error).constructor.name;
      }
    };
    const results = bodies.map((_, i) => {
      const read = app[`read${i}`];
      const full = world.spawn(app.Body({ mass: 8, position: [4, 5, 6] }), app.Point, app.Small);
      const other = world.spawn(app.Marked);
      const map = new Map<unknown, unknown>([[app.Body, { mass: 9, position: [7, 8, 9], list: [] }]]);
      return [full, other, map, undefined, null].map((e) => attempt(read, e));
    });
    world.destroy();
    return results;
  };
  const [written, compiled] = [await run(false), await run(true)];
  bodies.forEach((body, i) => expect(compiled[i], body).toEqual(written[i]));
});

it('throws for a missing record in a variable where the code reads it', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.resetModules();
  const core = await import('@koota/core');
  const source = `
    import {trait} from 'koota'
    export const Spot=trait({x:3, y:4})
    export const sum=(entity)=>{ const spot = entity.get(Spot); return spot.x + spot.y }
    export const gap=(entity, other)=>{ const a = entity.get(Spot), b = other.get(Spot); return a.x - b.y }
    export const guarded=(entity)=>{ const spot = entity.get(Spot); if (!entity.has(Spot)) return 0; return spot.x }
    export const noted=(entity, note)=>{ const spot = entity.get(Spot); note(); return spot.x }
  `;
  for (const optimize of [false, true]) {
    const app = await compileWith(core)(source, undefined, optimize);
    const world = core.createWorld();
    const [entity, empty] = [world.spawn(app.Spot), world.spawn()];
    expect([app.sum(entity), app.gap(entity, entity), app.guarded(entity)]).toEqual([7, -1, 3]);
    expect(() => app.sum(empty)).toThrow(TypeError);
    expect(() => app.gap(entity, empty)).toThrow(TypeError);
    expect(app.guarded(empty)).toBe(0);
    const note = vi.fn();
    expect(() => app.noted(empty, note)).toThrow(TypeError);
    expect(note).toHaveBeenCalledOnce();
    world.destroy();
  }
});

it('reads the state of a machine', async () => {
  const core = await import('@koota/core');
  const source = `
    import {machine, trait} from 'koota'
    export const Idle=trait(), Moving=trait({speed:2, to:[1, 2]})
    export const Motion=machine({states: {Idle, Moving}, initial: Idle})
    export const speed=(e)=>e.get(Moving)?.speed
    export const target=(e)=>{ const {to} = e.get(Moving); return to }
    export const state=(e)=>e.get(Moving)
  `;
  for (const optimize of [false, true]) {
    const app = await compileWith(core)(source, undefined, optimize);
    const world = core.createWorld();
    const entity = world.spawn(app.Motion);
    expect(app.speed(entity)).toBe(undefined);
    expect(app.state(entity)).toBe(undefined);
    app.Motion.enter(entity, app.Moving({ speed: 3 }));
    expect(app.speed(entity)).toBe(3);
    expect(app.target(entity)).toEqual([1, 2]);
    expect(app.state(entity)).toEqual({ speed: 3, to: [1, 2] });
    world.destroy();
  }
});

it('keeps a trait named entity and a relation named target in reach', async () => {
  const core = await import('@koota/core');
  const source = `
    import {relation, trait} from 'koota'
    export const entity=trait({x:7}), target=relation({store: {cost:2}})
    export const read=(e)=>e.get(entity).x
    export const cost=(e,owner)=>e.get(target(owner))?.cost
    export const find=(world,owner)=>world.query(target(owner)).length
  `;
  for (const optimize of [false, true]) {
    const app = await compileWith(core)(source, undefined, optimize);
    const world = core.createWorld();
    const owner = world.spawn();
    const child = world.spawn(app.entity, app.target(owner));
    expect([app.read(child), app.cost(child, owner), app.find(world, owner)]).toEqual([7, 2, 1]);
    // A map has a get of its own, which goes to the code as written.
    expect(app.read(new Map([[app.entity, { x: 3 }]]))).toBe(3);
    world.destroy();
  }
});

it('reads the same in an import cycle, before its module has run', async () => {
  const core = await import('@koota/core');
  const files = {
    'traits.ts': `
      import {trait, relation} from 'koota'
      export const Stats=trait({attack:3}), ChildOf=relation(), Grid=trait([{cell:0}])
    `,
    // The cycle calls the functions before systems.ts has run.
    'early.ts': `
      import {createWorld} from 'koota'
      import {Stats, Grid} from './traits'
      import {attackOf, countChildren, cells} from './systems'
      const world=createWorld(), entity=world.spawn(Stats)
      world.add(Grid)
      export const early=[attackOf(entity), countChildren(world, entity), cells(world)]
      world.destroy()
    `,
  };
  const source = `
    import {createWorld, trait, type World} from 'koota'
    import {Stats, ChildOf, Grid} from './traits'
    import {early} from './early'
    export function attackOf(e) { return e.get(Stats).attack }
    export function countChildren(world, e) { return world.query(ChildOf(e)).length }
    export function cells(world: World) { return world.get(Grid).count }
    const Local=trait({x:4}), world=createWorld(), x=world.spawn(Local).get(Local).x
    world.destroy()
    export const result=[...early, x]
  `;
  for (const optimize of [false, true]) {
    const app = await compileWith(core)(source, files, optimize);
    expect(app.result).toEqual([3, 0, 0, 4]);
  }
});

it('checks the entity in development', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.resetModules();
  const core = await import('@koota/core');
  const source = `
    import {trait} from 'koota'
    export const Stats=trait({attack:5})
    export const read=(e)=>e.get(Stats).attack
  `;
  for (const optimize of [false, true]) {
    const app = await compileWith(core)(source, undefined, optimize);
    const world = core.createWorld();
    const entity = world.spawn(app.Stats);
    expect(app.read(entity)).toBe(5);
    entity.destroy();
    expect(() => app.read(entity)).toThrow('ENTITY_ALIVE');
    world.destroy();
  }
});

it('reads a table that an entity owns', async () => {
  const core = await import('@koota/core');
  const source = `
    import {system, trait, u8, R} from 'koota'
    export const Cells=trait([{kind:u8(2)}])
    export const grow=system((world, entity, count)=>{ entity.get(Cells).resize(count); return entity.get(Cells).count })
    export const sum=system((world)=>{
      const out = { total: 0 }
      world.query(R(Cells)).each((cells)=>{
        for (let row=0; row<cells.count; row++) out.total += cells.columns.kind[row]
      })
      return out.total
    })
    export const make=system((world)=>world.spawn(Cells))
  `;
  for (const optimize of [false, true]) {
    const app = await compileWith(core)(source, undefined, optimize);
    const world = core.createWorld();
    const grid = app.make(world);
    app.make(world);
    expect(app.grow(world, grid, 3)).toBe(3);
    expect(app.sum(world)).toBe(6);
    world.destroy();
  }
});

it.each(['production', 'development'])('reads another entity at each row in %s', async (mode) => {
  vi.stubEnv('NODE_ENV', mode);
  vi.resetModules();
  const core = await import('@koota/core');
  const source = `
    import {system,trait,relation,R} from 'koota'
    export const Place=trait({x:0,scale:1}), Local=trait({x:0}), World=trait({x:0}), Tag=trait()
    export const PartOf=relation({exclusive:true})
    export const place=system((world,state)=>{
      world.query(R(Local),World,PartOf('*')).each((local,part,actor)=>{
        const base=state.places.get(actor)
        part.x=base.x+local.x*base.scale
      })
    })
  `;
  const play = async (optimize: boolean) => {
    const app = await compileWith(core)(source, undefined, optimize);
    const world = core.createWorld();
    const state = { places: world.query(core.R(app.Place)) };
    const actors = [1, 2, 3].map((x) => world.spawn(app.Place({ x, scale: x })));
    const parts = [0, 1, 2, 3, 4].map((x) =>
      world.spawn(app.Local({ x }), app.World, app.PartOf(actors[x % 3]))
    );
    const log: unknown[] = [];
    const look = () => {
      app.place(world, state);
      log.push(parts.map((part) => part.get(app.World)!.x));
    };
    look();
    actors[0].set(app.Place, { x: 10 });
    parts[1].add(app.PartOf(actors[0]));
    look();
    // The actors no longer share a table.
    actors[1].add(app.Tag);
    look();
    actors[1].remove(app.Tag);
    actors[2].remove(app.Place);
    expect(() => app.place(world, state)).toThrow(optimize ? 'VIEW_MEMBER' : undefined);
    parts[2].destroy();
    parts.splice(2, 1);
    look();
    world.destroy();
    return log;
  };
  expect(await play(true)).toEqual(await play(false));
});
