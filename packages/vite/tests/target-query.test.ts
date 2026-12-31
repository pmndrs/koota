import type { Entity } from '@koota/core';
import { expect, it, vi } from 'vitest';
import { compileWith } from './compile';

const source = `
  import {system, trait, relation, createAdded, Not, R, Self} from 'koota'
  import {total} from './traits'
  export const OwnedBy=relation({exclusive:true}), Likes=relation({store:{much:1}})
  export const Price=trait({value:1}), Hidden=trait()
  const Added=createAdded()
  const items=(world, owner)=>[...world.query(OwnedBy(owner))]
  export const list=system((world, owner)=>{
    let sum=0
    world.query(OwnedBy(owner), R(Price), Not(Hidden)).each((price)=>{ sum+=price.value })
    return [sum, total(world, owner)]
  })
  export const first=system((world, owner)=>world.queryFirst(Price, OwnedBy(owner)))
  export const any=system((world, owner)=>world.queryFirst(OwnedBy(owner)))
  export const chain=system((world, owner)=>items(world, items(world, owner)[0] ?? owner))
  export const nested=system((world)=>{
    const seen=[]
    world.query(Price, Self).each((price, entity)=>{
      if (world.queryFirst(OwnedBy(entity)) !== undefined) seen.push(entity)
    })
    return seen
  })
  export const live=system((world, owner)=>world.query(OwnedBy(owner)))
  export const fans=system((world, liked)=>world.query(Likes(liked), Self).map((entity)=>entity))
  export const fresh=system((world, owner)=>world.query(Added(Price), OwnedBy(owner)).length)
  export const wrapped=(host, owner)=>host.query(OwnedBy(owner), Price)
`;
const traits = `
  import {relation, trait} from 'koota'
  export const Held=trait({count:1}), HeldBy=relation()
  export function total(world, owner) {
    let sum=0
    for (const item of world.query(Held, HeldBy(owner))) sum+=item.get(Held).count
    return sum
  }
`;

it.each(['production', 'development'])('runs queries by target in %s', async (mode) => {
  vi.stubEnv('NODE_ENV', mode);
  vi.resetModules();
  const core = await import('@koota/core');
  const compile = compileWith(core);
  const play = async (optimize: boolean) => {
    const app = await compile(source, traits, optimize);
    const world = core.createWorld();
    const other = core.createWorld();
    const log: unknown[] = [];
    // The runs take different ids, so an entity is logged by when it was spawned.
    const spawned: unknown[] = [];
    const spawn: typeof world.spawn = (...terms) => {
      const entity = world.spawn(...terms);
      spawned.push(entity);
      return entity;
    };
    const label = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(label);
      return spawned.includes(value) ? `entity ${spawned.indexOf(value)}` : value;
    };
    const look = (owner: unknown) => {
      for (const name of ['list', 'first', 'any', 'chain', 'fans', 'fresh', 'live']) {
        let result: unknown;
        try {
          result = app[name](world, owner);
          if (name === 'live') result = (result as { toArray(): unknown[] }).toArray();
        } catch (error) {
          result = (error as Error).constructor.name;
        }
        // These two answer with numbers.
        log.push(name, name === 'list' || name === 'fresh' ? result : label(result));
      }
      log.push(label(app.nested(world)));
    };
    const [a, b] = [spawn(app.Price), spawn(app.Price)];
    look(a);
    const items = [1, 2, 3].map((value) => spawn(app.Price({ value }), app.OwnedBy(a)));
    items[0].add(app.Likes(b));
    look(a);
    look(b);
    // A pair can move, leave and come back while its query is kept.
    items[0].add(app.OwnedBy(b));
    items[1].add(app.Hidden);
    look(a);
    look(b);
    items[2].remove(app.OwnedBy(a));
    look(a);
    look('*');
    look(undefined);
    // Each world has queries of its own, though it can use the same ids after a reset.
    const elsewhere = other.spawn(app.Price);
    other.spawn(app.Price({ value: 7 }), app.OwnedBy(elsewhere));
    log.push(app.list(other, elsewhere), app.list(world, a));
    // The same view follows its target.
    const kept = spawn();
    const view = app.live(world, kept);
    expect(app.live(world, kept)).toBe(view);
    const late = spawn(app.OwnedBy(kept));
    expect(view.toArray()).toEqual([late]);
    kept.destroy();
    expect(view.toArray()).toEqual([]);
    b.destroy();
    look(a);
    world.reset();
    const again = spawn(app.Price);
    look(again);
    spawn(app.Price({ value: 9 }), app.OwnedBy(again));
    look(again);
    // Something else with a query method gets the terms as they are written.
    const host = { query: (...terms: unknown[]) => terms.length };
    log.push(app.wrapped(host, a));
    world.destroy();
    other.destroy();
    return log;
  };
  expect(await play(true)).toEqual(await play(false));
});

it('changes the entities it goes over', async () => {
  const core = await import('@koota/core');
  const source = `
    import {system, trait, relation} from 'koota'
    export const HeldBy=relation({exclusive:true}), Card=trait()
    export const pass=system((world, from, to)=>{
      for (const card of world.query(HeldBy(from), Card)) card.add(HeldBy(to))
    })
  `;
  for (const optimize of [true, false]) {
    const app = await compileWith(core)(source, undefined, optimize);
    const world = core.createWorld();
    const [from, to] = [world.spawn(), world.spawn()];
    const cards = [0, 1, 2].map(() => world.spawn(app.Card, app.HeldBy(from)));
    app.pass(world, from, to);
    expect(world.query(app.HeldBy(from)).length).toBe(0);
    expect(cards.map((card) => card.targetFor(app.HeldBy))).toEqual([to, to, to]);
    world.destroy();
  }
});

it('walks the entities of a target while its body changes the world', async () => {
  const core = await import('@koota/core');
  const source = `
    import {system, trait, relation, R, Not, Self} from 'koota'
    export const MemberOf=relation({exclusive:true}), Hidden=trait()
    export const Health=trait({value:0}), Armor=trait({value:0})
    export const heal=system((world, squads, visit)=>{
      let healed=0
      const add=(health, armor, member)=>{
        if (health.value>8) return
        health.value+=armor.value
        healed++
        visit(member)
      }
      for (const squad of squads) world.query(MemberOf(squad), Health, R(Armor), Self, Not(Hidden)).each(add)
      return healed
    })
  `;
  const play = async (optimize: boolean) => {
    const app = await compileWith(core)(source, undefined, optimize);
    const world = core.createWorld();
    const squads = [world.spawn(), world.spawn(), world.spawn()];
    const members = [1, 2, 3, 4, 5].map((value) =>
      world.spawn(app.Health({ value }), app.Armor({ value }), app.MemberOf(squads[value % 2]))
    );
    members[0].add(app.Hidden);
    const log: unknown[] = [];
    const heal = (visit: (member: Entity) => void = () => {}) => {
      log.push(app.heal(world, squads, visit));
      log.push(members.map((member) => member.isAlive() && member.get(app.Health)!.value));
    };
    heal();
    // A member that leaves or dies is still visited, and one that joins waits for the next walk.
    heal((member) => {
      if (member === members[1]) members[3].destroy();
      if (member === members[2]) member.add(app.MemberOf(squads[2]));
      world.spawn(app.Health, app.Armor({ value: 1 }), app.MemberOf(squads[1]));
    });
    heal();
    // A body that throws keeps what it wrote and leaves the world ready for the next walk.
    expect(() =>
      heal((member) => {
        member.add(app.Hidden);
        throw new Error('stop');
      })
    ).toThrow('stop');
    heal();
    const changed: unknown[] = [];
    world.onChange(app.Health, (entity) => changed.push(entity.get(app.Health)!.value));
    heal();
    log.push(changed);
    world.destroy();
    return log;
  };
  expect(await play(true)).toEqual(await play(false));
});

it('walks the entities of a target beside other compiled code', async () => {
  const core = await import('@koota/core');
  // The second module is left on one line, as a package would ship it.
  const source = `
    import {system} from 'koota'
    import {ChildOf, Health} from './traits'
    export {both} from './packed.js'
    export {ChildOf, Health}
    export const heal=system((world, root)=>{
      for (const squad of world.query(ChildOf(root))) world.query(ChildOf(squad), Health).each((health)=>{ health.value+=1 })
    })
  `;
  const packed = `import {system} from 'koota';import {ChildOf,Health} from './traits.ts';export const both=system((world,a,b)=>{world.query(ChildOf(a),Health).each((h)=>{h.value+=1});world.query(ChildOf(b),Health).each((h)=>{h.value*=3});});`;
  const play = async (optimize: boolean) => {
    const app = await compileWith(core)(
      source,
      {
        'traits.ts': `import {relation, trait} from 'koota'\nexport const ChildOf=relation({exclusive:true}), Health=trait({value:1})`,
        'packed.js': packed,
      },
      optimize
    );
    const world = core.createWorld();
    const root = world.spawn();
    const squads = [world.spawn(app.ChildOf(root)), world.spawn(app.ChildOf(root))];
    const members = [0, 1, 2, 3].map((i) => world.spawn(app.Health, app.ChildOf(squads[i % 2])));
    app.heal(world, root);
    app.both(world, squads[0], squads[1]);
    const values = members.map((member) => member.get(app.Health)!.value);
    world.destroy();
    return values;
  };
  expect(await play(true)).toEqual([3, 6, 3, 6]);
  expect(await play(false)).toEqual([3, 6, 3, 6]);
});
