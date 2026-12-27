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
    export const burst=system((world)=>{
      world.query(Position).each((position)=>{ if (position.x === 7) world.spawn(Position({ x: position.x + 1 }), IsAlive) })
    })
  `;
  const results = [];
  for (const optimize of [false, true]) {
    const { app, code } = await compile(source, undefined, optimize);
    // Each list has one spawner.
    expect(code.match(/createSpawner\(/g)?.length ?? 0).toBe(optimize ? 8 : 0);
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
      // The spawns run again once Position has moved to a store of its own, which removing it
      // often brings about, and after a reset.
      if (round === 0) {
        const held = [...world.query(app.Position)];
        for (let pass = 0; pass < 100; pass++) {
          for (const entity of held) {
            const value = entity.get(app.Position);
            entity.remove(app.Position);
            entity.add(app.Position(value));
          }
        }
      }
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

it('spawns from wherever a world is at hand', async () => {
  const core = await import('@koota/core');
  const { app, code } = await compileWith(core)(`
    import {createWorld, trait} from 'koota'
    export const Position=trait({x:0}), IsEnemy=trait(), InLevel=trait(()=>({level:null}))
    export const world=createWorld()
    export const fromList=(points)=>points.map((point)=>world.spawn(Position(point), IsEnemy))
    export class Level {
      world = world
      add(x) { return this.world.spawn(Position({ x })) }
    }
    export const follow=(entity)=>entity.get(InLevel).level.world.spawn(Position({ x: entity.get(Position).x }), IsEnemy)
    export const pool={ spawned: [], spawn(...traits) { this.spawned.push(traits); return this } }
    export const fromPool=()=>pool.spawn(IsEnemy)
  `);
  expect(code.match(/createSpawner\(/g)).toHaveLength(3);
  const enemies = app.fromList([{ x: 1 }, { x: 2 }]);
  expect(enemies.map((entity: any) => entity.get(app.Position).x)).toEqual([1, 2]);
  expect(app.world.query(app.Position, app.IsEnemy).length).toBe(2);
  expect(new app.Level().add(3).get(app.Position)).toEqual({ x: 3 });
  const leader = app.world.spawn(app.Position({ x: 4 }), app.InLevel({ level: new app.Level() }));
  expect(app.follow(leader).get(app.Position)).toEqual({ x: 4 });
  // Something else with a spawn of its own gets the call as it is written.
  expect(app.fromPool()).toBe(app.pool);
  expect(app.pool.spawned).toEqual([[app.IsEnemy]]);
  app.world.destroy();
});

it('spawns every entity of a loop', async () => {
  const core = await import('@koota/core');
  const { app, code } = await compileWith(core)(`
    import {trait} from 'koota'
    export const Tile=trait({height:1, kind:'grass'}), IsSolid=trait(), Items=trait({list:()=>[]})
    export function tiles(world, count) { for (let i = 0; i < count; i++) world.spawn(Tile, IsSolid) }
    export function chests(world, count) { for (let i = 0; i < count; i++) world.spawn(Tile, Items) }
    export function fill(world, from, to, traits) { for (let i = from; i < to; i++) { world.spawn(...traits) } }
  `);
  expect(code.match(/spawnRows\(/g)).toHaveLength(3);
  const world = core.createWorld();
  app.tiles(world, 3);
  app.tiles(world, 100);
  app.fill(world, 20, 120, [app.IsSolid, app.Tile]);
  const tiles = [...world.query(app.Tile, app.IsSolid)];
  expect(new Set(tiles).size).toBe(203);
  tiles[150].set(app.Tile, { height: 5 });
  tiles[10].destroy();
  expect(tiles[150].get(app.Tile)).toEqual({ height: 5, kind: 'grass' });
  expect(tiles[202].get(app.Tile)).toEqual({ height: 1, kind: 'grass' });
  expect(world.query(app.Tile).length).toBe(202);

  // Each chest has a list of its own.
  app.chests(world, 50);
  const [first, second] = world.query(app.Items);
  first.get(app.Items).list.push('key');
  expect(second.get(app.Items).list).toEqual([]);

  // A subscriber hears of each entity.
  const added = vi.fn();
  world.onAdd(app.IsSolid, added);
  app.tiles(world, 40);
  expect(added).toHaveBeenCalledTimes(40);
  world.destroy();
});

const parts = `
  import {system, trait, relation, identifier, machine, createAdded} from 'koota'
  export const Position=trait({x:0}), Extra=trait({at:()=>[]}), Slot=trait({id:0}).setStorage('sparse')
  export const Idle=trait(), Walking=trait({speed:1}), Requested=trait({again:false}), Following=trait()
  export const Locomotion=machine({states:{Idle, Walking}, initial:Idle})
  export const Navigation=machine({states:{Requested, Following}, initial:Requested})
  export const PartOf=relation({exclusive:true, store:{order:1, note:()=>'new'}}), Likes=relation({store:{much:1}}), Near=relation()
  export const Id=identifier(), Team=identifier({exclusive:false}), Seat=identifier({scope:PartOf})
  export const log=[]
  const note=(value)=>(log.push(value), value)
  export const bare=system((world, x)=>world.spawn(Position({x}), Locomotion, Navigation))
  export const state=system((world, speed)=>world.spawn(Walking({speed}), Position, Requested({again:true})))
  export const given=system((world, value)=>world.spawn(Walking(value), Following))
  export const member=system((world, x, parent)=>world.spawn(PartOf(parent, {order:note(x)}), Position({x:note(x+1)}), Extra))
  export const fans=system((world, x, liked, near)=>world.spawn(Likes(liked), Position({x}), Near(near)))
  export const named=system((world, x, id)=>world.spawn(Position({x}), Id(id), Team('red')))
  export const seat=system((world, x, parent)=>world.spawn(Seat('front'), Position({x}), PartOf(parent)))
  export const slot=system((world, id, parent)=>world.spawn(Slot({id}), PartOf(parent)))
  export const only=system((world, parent)=>world.spawn(Near(parent)))
  export const added=system((world)=>world.query(Added(Idle)).length)
  const Added=createAdded()
`;

it.each(['production', 'development'])('spawns states, pairs and keys in %s', async (mode) => {
  vi.stubEnv('NODE_ENV', mode);
  vi.resetModules();
  const core = await import('@koota/core');
  const compile = compileWith(core);
  const play = async (optimize: boolean) => {
    const { app, code } = await compile(parts, undefined, optimize);
    expect(code.match(/createSpawner\(/g)?.length ?? 0).toBe(optimize ? 9 : 0);
    const world = core.createWorld();
    const seen: unknown[] = [];
    const spawned: unknown[] = [];
    // The runs take different ids, so an entity is logged by when it was spawned.
    const label = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(label);
      return spawned.includes(value) ? `entity ${spawned.indexOf(value)}` : value;
    };
    const plain = ['Position', 'Extra', 'Slot', 'Idle', 'Walking', 'Requested', 'Following'];
    const marks = [...plain, 'Locomotion', 'Navigation'];
    const read = (entity: any) => [
      marks.map((name) =>
        entity.has(app[name]) ? structuredClone(entity.get(app[name]) ?? true) : null
      ),
      app.Locomotion[core.$internal].machine.revision(world, entity),
      ['PartOf', 'Likes', 'Near', 'Id', 'Team', 'Seat'].map((name) => [
        label(entity.targetsFor(app[name])),
        name === 'PartOf' || name === 'Likes'
          ? entity.targetsFor(app[name]).map((target: any) => entity.get(app[name](target)))
          : [],
      ]),
    ];
    const attempt = (name: string, ...args: unknown[]) => {
      const alive = world.entities.length;
      try {
        const entity = app[name](world, ...args);
        spawned.push(entity);
        seen.push(name, read(entity));
        return entity;
      } catch (error) {
        // Nothing is left of a spawn that throws.
        seen.push(name, (error as Error).message.replace(/\d+/g, 'n'), world.entities.length - alive);
      }
    };
    const round = (base: number) => {
      const parent = attempt('bare', base);
      attempt('state', base);
      attempt('given', { speed: base });
      attempt('given', undefined);
      attempt('member', base, parent);
      attempt('fans', base, parent, parent);
      attempt('named', base, `id ${base}`);
      attempt('seat', base, parent);
      attempt('slot', base, parent);
      attempt('only', parent);
      // Keys that are taken and targets that are gone or no entity at all.
      attempt('named', base, `id ${base}`);
      attempt('named', base, Number.NaN);
      attempt('seat', base, parent);
      const gone = world.spawn();
      gone.destroy();
      for (const target of [gone, undefined, '*']) {
        attempt('member', base, target);
        attempt('fans', base, target, parent);
        attempt('seat', base, target);
      }
      attempt('given', {
        get speed() {
          throw new Error('no speed');
        },
      });
      seen.push(
        label(world.lookup(app.Id(`id ${base}`))),
        label([...world.query(app.PartOf(parent))]),
        label([...world.query(app.Idle, app.Position)]),
        world.query(core.Not(app.Position)).length,
        app.added(world)
      );
      return parent;
    };
    for (let i = 0; i < 4; i++) round(i);
    // From here on somebody listens to the plain traits, the states, the pairs and the keys.
    const events: unknown[] = [];
    const heard = ['Position', 'Extra', 'Idle', 'Locomotion', 'Requested', 'PartOf', 'Likes', 'Id'];
    const unsubs = heard.map((name) =>
      world.onAdd(app[name], (entity: any, target: unknown) => {
        events.push(
          name,
          marks.map((mark) => entity.has(app[mark])),
          label(target)
        );
      })
    );
    unsubs.push(
      world.onEnter([app.Idle, app.Position], () => events.push('enter')),
      world.onEnter([core.Not(app.Position)], () => events.push('without')),
      world.onTransition(app.Navigation, (_entity, from, to) => {
        events.push('transition', from, to === app.Requested);
      })
    );
    for (let i = 4; i < 7; i++) round(i);
    for (const unsub of unsubs) unsub();
    for (let i = 7; i < 9; i++) round(i);
    // A reset forgets the compiled spawns.
    world.reset();
    spawned.length = 0;
    for (let i = 0; i < 3; i++) round(i);
    world.destroy();
    return [seen, events, app.log];
  };
  expect(await play(true)).toEqual(await play(false));
});

it('follows traits to a module that nothing it imports can import back', async () => {
  const core = await import('@koota/core');
  const source = `
    import {createActions} from 'koota'
    import {Position} from './traits'
    export const actions=createActions((world)=>({ spawn: ()=>world.spawn(Position).get(Position) }))
  `;
  const files = {
    // A file of the app that imports only packages.
    'shapes.ts': `import {zero} from 'vectors'\nexport const none=()=>zero()`,
    // A file that leads back to the systems.
    'detour.ts': `import {actions} from './systems'\nexport const late=()=>actions`,
  };
  for (const [module, imported, found] of [
    ['vectors', 'zero', true],
    ['./shapes', 'none', true],
    ['./systems', 'actions', false],
    ['./detour', 'late', false],
  ] as const) {
    // A type is gone before the code runs, so importing one from the app closes no cycle.
    const { app, code } = await compileWith(core)(source, {
      ...files,
      'traits.ts': `import {trait} from 'koota'\nimport type {Actions} from './systems'\nimport {${imported}} from '${module}'\nexport const Position=trait(()=>[typeof ${imported}])`,
    });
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
