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
    const { app, code } = await compile(source, traits, optimize);
    // Queries that name the same terms share one. A query with a tracking term is left as written.
    expect(code.match(/createTarget(Query|Walk|List)\(/g)?.length ?? 0).toBe(optimize ? 7 : 0);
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
    import {system, trait, relation, ordered, Self} from 'koota'
    export const HeldBy=relation({exclusive:true}), Hand=ordered(HeldBy), Slot=trait({at:0})
    export const drop=system((world, from, to)=>{
      for (const card of world.query(HeldBy(from), Slot)) card.add(HeldBy(to))
      world.query(HeldBy(to), Slot).each(((slot)=>{ slot.at=9 }))
    })
    export const arrange=system((world)=>{
      world.query(Hand).each((hand)=>{
        let at=0
        hand.select(Slot, Self).each((slot, card)=>{
          slot.at=at++
          if (at===1) hand.moveTo(card, 2)
        })
      })
    })
  `;
  const play = async (optimize: boolean) => {
    const { app, code } = await compileWith(core)(source, undefined, optimize);
    expect(code.includes('createTargetList(') && code.includes('createListWalk(')).toBe(optimize);
    const world = core.createWorld();
    const [from, to] = [world.spawn(app.Hand), world.spawn(app.Hand)];
    const cards = [0, 1, 2].map(() => world.spawn(app.Slot, app.HeldBy(from)));
    app.drop(world, from, to);
    app.arrange(world);
    const order = [from, to].map((owner) =>
      owner.get(app.Hand).map((card: (typeof cards)[0]) => [cards.indexOf(card), card.get(app.Slot)])
    );
    world.destroy();
    return order;
  };
  const moved = [
    [1, { at: 1 }],
    [2, { at: 2 }],
    [0, { at: 0 }],
  ];
  expect(await play(true)).toEqual([[], moved]);
  expect(await play(false)).toEqual([[], moved]);
});
