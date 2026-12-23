import { expect, it, vi } from 'vitest';
import { compileWith } from './compile';

// Development checks are fixed when the core loads, so each mode loads a copy of its own.
it.each(['production', 'development'])('spawns the same entities in %s', async (mode) => {
  vi.stubEnv('NODE_ENV', mode);
  vi.resetModules();
  const core = await import('@koota/core');
  const compile = compileWith(core);
  const source = `
    import {system, createActions, trait, relation} from 'koota'
    export const Position=trait({x:1, y:2}), Path=trait({points:[0,0], at:()=>[]}), IsAlive=trait()
    export const Mesh=trait(()=>({name:'none'})), Slot=trait({id:0}).setStorage('sparse')
    export const ChildOf=relation()
    export const log=[]
    const note=(value)=>(log.push(value), value)
    export const actions=createActions((world)=>({
      order: ()=>world.spawn(Position({ y: note(4), x: note(3) }), IsAlive, Mesh({ name: note('a') })),
      whole: (value)=>world.spawn(Position(value), Path({ ...value, points: [5, 6] })),
      odd: (y)=>world.spawn(Position({ x: (note(1), note(2)), y, z: note(9) }), Path),
      sparse: (id)=>world.spawn(Slot({ id }), Position({ x: id })),
      child: (parent, x)=>world.spawn(ChildOf(parent), Position({ x })),
      nested: (x)=>world.spawn(Position({ x: world.spawn(Position({ x })).get(Position).x + 1 }), IsAlive),
    }))
    export const total=system((world)=>{
      let sum = 0
      world.query(Position).each((position)=>{ sum += position.x })
      return world.spawn(Slot({ id: sum }), Mesh)
    })
    export const total2=system((world)=>{
      let id = 0
      world.query(Position).each((position)=>{ id += position.x })
      return world.spawn(Slot({ id }), Mesh)
    })
    export const lift=system((world)=>{ world.query(Position).each((position)=>{ position.y += 1 }) })
    export const burst=system((world)=>{
      world.query(Position).each((position)=>{ if (position.x === 7) world.spawn(Position({ x: position.x + 1 }), IsAlive) })
    })
  `;
  const results = [];
  for (const optimize of [false, true]) {
    const { app, code } = await compile(source, undefined, optimize);
    // Each list has one spawner, and the spawn with a relation keeps the call as written.
    expect(code.match(/createSpawner\(/g)?.length ?? 0).toBe(optimize ? 7 : 0);
    const world = core.createWorld();
    const actions = app.actions(world);
    const seen: unknown[] = [];
    const read = (entity: any) =>
      [app.Position, app.Path, app.Mesh, app.Slot, app.IsAlive].map((trait) =>
        entity.has(trait) ? structuredClone(entity.get(trait) ?? true) : null
      );
    for (let round = 0; round < 3; round++) {
      const parent = actions.order();
      const spawned = [
        parent,
        actions.whole({ x: 5 }),
        actions.whole(undefined),
        actions.odd(8),
        actions.sparse(7),
        actions.child(parent, 6),
        actions.nested(10),
        app.total(world),
        app.total2(world),
      ];
      app.burst(world);
      seen.push(spawned.map(read), world.query(app.Position, app.IsAlive).length);
      // The spawns run again once the trait has moved to a store of its own, and after a reset.
      if (round === 0) app.lift(world);
      if (round === 1) world.reset();
    }
    results.push([seen, app.log]);
    world.destroy();
  }
  expect(results[1]).toEqual(results[0]);
});

it.each(['production', 'development'])(
  'runs hooks and leaves no entity behind when a value throws in %s',
  async (mode) => {
    vi.stubEnv('NODE_ENV', mode);
    vi.resetModules();
    const core = await import('@koota/core');
    const { app, code } = await compileWith(core)(`
    import {createActions, trait} from 'koota'
    export const Health=trait({value:5}), Mana=trait({value:1})
    export const actions=createActions((world)=>({ spawn: (health)=>world.spawn(Health(health), Mana({ value: 2 })) }))
  `);
    expect(code).toContain('createSpawner(');
    const world = core.createWorld();
    const { spawn } = app.actions(world);
    spawn({ value: 1 });
    const added: unknown[] = [];
    const unsub = world.onAdd(app.Health, (entity) => {
      added.push([entity.get(app.Health), entity.get(app.Mana)]);
      entity.remove(app.Mana);
    });
    const entity = spawn({ value: 3 });
    expect(added).toEqual([[{ value: 3 }, { value: 2 }]]);
    expect(entity.has(app.Mana)).toBe(false);
    unsub();
    const broken = {
      get value() {
        throw new Error('no value');
      },
    };
    expect(() => spawn(broken)).toThrow('no value');
    expect(world.query(app.Health).length).toBe(2);
    expect(spawn({ value: 4 }).get(app.Health)).toEqual({ value: 4 });
    world.destroy();
  }
);

it('follows traits to a module that imports packages but not the app', async () => {
  const core = await import('@koota/core');
  const source = `
    import {createActions} from 'koota'
    import {Position} from './traits'
    export const actions=createActions((world)=>({ spawn: ()=>world.spawn(Position).get(Position) }))
  `;
  for (const [module, found] of [
    ['vectors', true],
    ['./systems', false],
  ] as const) {
    const imported = found ? 'zero' : 'actions';
    const { app, code } = await compileWith(core)(
      source,
      `import {trait} from 'koota'\nimport {${imported}} from '${module}'\nexport const Position=trait(()=>[typeof ${imported}])`
    );
    expect(code.includes('createSpawner(')).toBe(found);
    const world = core.createWorld();
    expect(app.actions(world).spawn()).toEqual(['function']);
    world.destroy();
  }
});

it('rejects a required value left out in development', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.resetModules();
  const core = await import('@koota/core');
  const { app } = await compileWith(core)(`
    import {createActions, required, trait} from 'koota'
    export const Owner=trait({name:required(), level:1}), Tag=trait()
    export const actions=createActions((world)=>({ spawn: (owner)=>world.spawn(Owner(owner), Tag) }))
  `);
  const world = core.createWorld();
  const { spawn } = app.actions(world);
  // The first spawn goes through world.spawn and the ones after it through the compiled spawner.
  for (let i = 0; i < 3; i++)
    expect(spawn({ name: 'a' }).get(app.Owner)).toEqual({ name: 'a', level: 1 });
  expect(() => spawn({ level: 2 })).toThrow('REQUIRED_VALUE');
  expect(world.query(app.Owner).length).toBe(3);
  world.destroy();
});
