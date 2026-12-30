import * as core from '@koota/core';
import { expect, it } from 'vitest';
import { compileWith } from './compile';

const compile = compileWith(core);

it('runs each query on the current world', async () => {
  const app = await compile(
    `
    import {system as run, R, Not} from 'koota'
    import {Position as P, Velocity, Frozen} from './traits'
    export {P,Velocity,Frozen}
    export const move = run(game=>{
      const view = game.query(P, R(Velocity), Not(Frozen))
      view.each((p,v)=>{p.x+=v.x})
      return game.queryFirst(P, R(Velocity), Not(Frozen))
    })
  `,
    `
    import * as k from 'koota'
    export const Position=k.trait({x:0})
    export const Velocity=k.trait({x:1})
    export const Frozen=k.trait()
  `
  );
  const a = core.createWorld(),
    b = core.createWorld();
  const first = a.spawn(app.P, app.Velocity);
  const second = b.spawn(app.P, app.Velocity, app.Frozen);
  expect(app.move(a)).toBe(first);
  expect(app.move(b)).toBeUndefined();
  second.remove(app.Frozen);
  expect(app.move(b)).toBe(second);
  expect(first.get(app.P)).toEqual({ x: 1 });
  expect(second.get(app.P)).toEqual({ x: 1 });
  a.destroy();
  b.destroy();
});

it('keeps captures local across calls and takes traits as arguments', async () => {
  const app = await compile(`
    import * as ecs from 'koota'
    export const A=ecs.trait({x:0}), B=ecs.trait({x:100})
    export const move=ecs.system((world, T, dt)=>{
      let total=0
      world.query(T).each(p=>{p.x+=dt; total+=p.x})
      return total
    })
    export const other=ecs.system((world, A)=>{
      const f = world.query(A)
      return f.length
    })
  `);
  const world = core.createWorld();
  world.spawn(app.A, app.B);
  world.spawn(app.A);
  expect(app.move(world, app.A, 1)).toBe(2);
  expect(app.move(world, app.B, 3)).toBe(103);
  expect(app.other(world, app.B)).toBe(1);
  world.destroy();
});

it('runs predicates and added readers each tick', async () => {
  const app = await compile(`
    import {system,trait,Where,createAdded,R} from 'koota'
    export const Score=trait({x:1})
    const Added=createAdded()
    export default system((world,minimum)=>{
      let total=0
      world.query(Added(Score)).select(R(Score)).each(score=>{total+=score.x})
      return [total,world.query(Where(Score,s=>s.x>=minimum)).length]
    })
  `);
  const world = core.createWorld();
  world.spawn(app.Score);
  expect(app.default(world, 1)).toEqual([1, 1]);
  expect(app.default(world, 2)).toEqual([0, 0]);
  world.spawn(app.Score({ x: 3 }));
  expect(app.default(world, 2)).toEqual([3, 1]);
  world.destroy();
});

it('reads a record again through its entity inside a walk', async () => {
  const app = await compile(`
    import {trait,system,Read as R,f32,Not,Self as Entity,Index,Row} from 'koota'
    export const P=trait({x:1}), V=trait({x:f32(2)}), Tag=trait()
    const Disabled=trait()
    export const move=system(world=>{
      world.query(Tag,Entity,P,Index,Row,R(V),Not(Disabled)).each((e,p,i,row,v)=>{
        const snapshot = e.get(P)
        snapshot.x=99
        p.x+=i+row
        p.x += e.get(V).x
        { const v={x:100}; p.x += e.get(V).x + v.x }
        e.get(V).x=22
      })
    })
  `);
  const world = core.createWorld();
  const entity = world.spawn(app.P, app.V, app.Tag);
  app.move(world);
  expect(entity.get(app.P)).toEqual({ x: 105 });
  expect(entity.get(app.V)).toEqual({ x: 2 });
  world.destroy();
});

it('retains immediate set notifications, including unchanged values and silent writes', async () => {
  const source = `
    import {trait,system} from 'koota'
    export const P=trait({x:1,y:9}).setStorage('table'), V=trait({x:2})
    export const move=system(world=>{
      world.query(P,V).forEach((e,i)=>{
        e.set(P,{x:e.get(P).x + e.get(V).x + i})
        e.set(P,{x:e.get(P).x})
        e.set(P,{x:0},false)
      })
      world.query(P).forEach(e=>e.set(P,{x:e.get(P).x+1}))
    })
  `;
  for (const enabled of [false, true]) {
    const app = await compile(source, undefined, enabled);
    const world = core.createWorld();
    const first = world.spawn(app.P, app.V);
    const second = world.spawn(app.P, app.V);
    const events: unknown[] = [];
    world.onChange(app.P, (e) => events.push(e.get(app.P)));
    app.move(world);
    expect(events).toEqual([3, 3, 4, 4, 1, 1].map((x) => ({ x, y: 9 })));
    expect(first.get(app.P)).toEqual(second.get(app.P));
    world.destroy();
  }
});

it('queries the trait that a mutable import holds now', async () => {
  const app = await compile(
    `
    import {system} from 'koota'
    import {Value, swap} from './traits'
    export {Value, swap}
    export const step=system(world=>{
      world.query(Value).each(value=>{value.x++})
    })
  `,
    `
    import {trait} from 'koota'
    export let Value=trait({x:0})
    export function swap() { Value=trait({x:10}); return Value }
  `
  );
  const world = core.createWorld();
  const First = app.Value;
  const Second = app.swap();
  const entity = world.spawn(First, Second);
  app.step(world);
  expect(entity.get(First)).toEqual({ x: 0 });
  expect(entity.get(Second)).toEqual({ x: 11 });
  world.destroy();
});

it('keeps totals local to a system call across walks and reentry', async () => {
  const app = await compile(`
    import {system,trait} from 'koota'
    export const Mass=trait({value:0.5})
    export const weigh=system((world, scale, nest)=>{
      let total=0
      let count=0
      world.query(Mass).each(m=>{
        total+=m.value*scale
        if (nest) nest()
      })
      world.query(Mass).forEach(()=>count++)
      return {total,count}
    })
  `);
  const world = core.createWorld();
  world.spawn(app.Mass);
  world.spawn(app.Mass({ value: 1 }));
  const nested: number[] = [];
  const result = app.weigh(world, 2, () => nested.push(app.weigh(world, 3).total));
  expect(nested).toEqual([4.5, 4.5]);
  expect(result).toEqual({ total: 3, count: 2 });
  expect(app.weigh(world, 1)).toEqual({ total: 1.5, count: 2 });
  world.destroy();
});

it('reads scalar destructuring and tuple elements at the original snapshot point', async () => {
  const source = `
    import {system,trait,f32,Self} from 'koota'
    export const P=trait({x:1,y:2,xy:f32([3,4])})
    export const step=system(world=>{
      const results=[]
      world.query(P,Self).each((p,e)=>{
        const {x:old,y}=e.get(P)
        const copy=e.get(P).xy
        const first=e.get(P).xy[0]
        e.get(P).xy[1]=100
        p.x=10
        p.xy.$1=20
        results.push([old,y,first,e.get(P).xy[1],copy])
      })
      return results
    })
  `;
  for (const enabled of [false, true]) {
    const app = await compile(source, undefined, enabled);
    const world = core.createWorld();
    world.spawn(app.P);
    expect(app.step(world)).toEqual([[1, 2, 3, 20, [3, 4]]]);
    world.destroy();
  }
});

it('reports only the traits that a walk writes', async () => {
  const app = await compile(`
    import {system,trait} from 'koota'
    export const P=trait({x:0}),V=trait({x:1})
    export const move=system(world=>{
      world.query(P,V).each((p,v)=>{p.x+=v.x})
    })
  `);
  const world = core.createWorld();
  const first = world.spawn(app.P, app.V);
  const second = world.spawn(app.P, app.V({ x: 2 }));
  const Changed = core.createChanged();
  world.query(Changed(app.V));
  const order = world.query(app.V).sortBy(app.V, (v) => v!.x);
  expect(order.toArray()).toEqual([first, second]);
  const events: string[] = [];
  world.onChange(app.P, () => events.push('P'));
  world.onChange(app.V, () => events.push('V'));
  app.move(world);
  expect(events).toEqual(['P', 'P']);
  expect(world.query(Changed(app.V)).length).toBe(0);
  first.set(app.V, { x: 5 });
  app.move(world);
  expect(order.toArray()).toEqual([second, first]);
  expect(world.query(Changed(app.V)).toArray()).toEqual([first]);
  expect(events).toEqual(['P', 'P', 'V', 'P', 'P']);
  expect(first.get(app.P).x).toBe(6);
  world.destroy();
});

it('walks beside captures, relation targets and world traits', async () => {
  const app = await compile(`
    import {system,trait,relation,Global} from 'koota'
    export const P=trait({x:0}),V=trait({x:1}),Time=trait({delta:2}),Mesh=trait(()=>({x:0}))
    export const ChildOf=relation({exclusive:true})
    export const move=system((world,scale)=>{
      world.query(P,V,Global(Time)).each((p,v,time)=>{p.x+=v.x*time.delta*scale})
    })
    export const sync=system((world,seen)=>{
      world.query(P,Mesh,ChildOf('*')).each((p,mesh,parent)=>{mesh.x=p.x;seen.push(parent)})
    })
  `);
  const world = core.createWorld();
  world.add(app.Time);
  const parent = world.spawn();
  const child = world.spawn(app.P, app.V, app.Mesh, app.ChildOf(parent));
  const seen: core.Entity[] = [];
  app.move(world, 3);
  app.sync(world, seen);
  expect(child.get(app.P).x).toBe(6);
  expect(child.get(app.Mesh).x).toBe(6);
  expect(seen).toEqual([parent]);
  world.destroy();
});

it('walks with named callbacks, unnamed records, nested reads and tuples', async () => {
  const app = await compile(`
    import {system,trait,machine,f32} from 'koota'
    export const P=trait({x:0}),V=trait({x:1,xy:f32([2,3])})
    const pair=()=>[4,5]
    export const Mass=trait({value:f32(pair())}),Box=trait(()=>({w:1}))
    export const IsIdle=trait(),IsMoving=trait()
    export const Motion=machine({states:{idle:IsIdle,moving:IsMoving},initial:IsIdle})
    const advance=(p,v)=>{p.x+=v.x}
    export const move=system(world=>{
      world.query(P,V).each(advance)
    })
    export const settle=system(world=>{
      world.query(Motion,P,V,Box).each((p)=>{p.x+=1})
    })
    export const pull=system(world=>{
      world.query(P,V,Mass).each((p,{xy},{value})=>{
        const {$0:a}=xy
        world.query(Box).each(box=>{box.w=p.x+a+xy.$1+value.at(0)+value.read()[1]})
      })
    })
  `);
  const world = core.createWorld();
  const entity = world.spawn(app.P, app.V, app.Mass, app.Box, app.Motion);
  app.move(world);
  app.settle(world);
  app.pull(world);
  expect(entity.get(app.P).x).toBe(2);
  expect(entity.get(app.Box).w).toBe(16);
  world.destroy();
});

it('walks records a function writes out, lists, selections and kept views', async () => {
  const app = await compile(`
    import {system,trait,relation,ordered} from 'koota'
    const vec=()=>({x:0,y:0})
    export const P=trait(vec),V=trait(()=>({x:1,y:2})),Box=trait({size:()=>({w:3})})
    export const Sum=trait({value:0}),ChildOf=relation(),Children=ordered(ChildOf)
    export const move=system(world=>{
      world.query(P,V).each((p,v)=>{p.x+=v.x;p.y+=v.y})
    })
    export const measure=system(world=>{
      world.query(Sum,Box).each((sum,{size})=>{sum.value+=size.w})
      world.query(Sum,Box).each((sum,box)=>{sum.value+=box.size.w})
      world.query(Sum,Children).each((sum,children)=>{sum.value+=children.length})
    })
    export const gather=system(world=>{
      const all=world.query(V)
      world.query(Sum).each(sum=>{all.each(v=>{sum.value+=v.x})})
      world.query(P,V,Sum).select(V,Sum).each((v,sum)=>{sum.value+=v.y})
    })
  `);
  const world = core.createWorld();
  const parent = world.spawn(app.P, app.V, app.Box, app.Sum, app.Children);
  world.spawn(app.ChildOf(parent));
  world.spawn(app.ChildOf(parent));
  app.move(world);
  app.measure(world);
  app.gather(world);
  expect(parent.get(app.P)).toEqual({ x: 1, y: 2 });
  expect(parent.get(app.Sum).value).toBe(11);
  world.destroy();
});

it('writes to an object of a record and through a kept view', async () => {
  const app = await compile(`
    import {system,trait} from 'koota'
    export const V=trait(()=>({x:1})),Box=trait({size:()=>({w:1})})
    export const Made=trait(()=>({at:{x:1}}))
    const grow=size=>{size.w++}
    export const move=system(world=>{
      world.query(V).each(v=>{v.x++})
      world.query(V).each(v=>{grow({w:v})})
      world.query(Box).each(({size})=>{grow(size)})
      world.query(Box).each(box=>{box.size.w++})
      world.query(Made).each(made=>{made.at.x++})
      const all=world.query(V)
      all.each(v=>{const x=v.x})
      all.each(v=>{v.x+=2})
      const boxes=world.query(Box)
      boxes.each(box=>{const w=box.size.w})
      return boxes
    })
  `);
  const world = core.createWorld();
  const entity = world.spawn(app.V, app.Box, app.Made);
  app.move(world);
  expect(entity.get(app.V)).toEqual({ x: 4 });
  expect(entity.get(app.Box).size).toEqual({ w: 3 });
  expect(entity.get(app.Made).at).toEqual({ x: 2 });
  world.destroy();
});

it('reads fields whose defaults come from a function', async () => {
  const app = await compile(`
    import {system,trait,f32} from 'koota'
    const origin=()=>[3,4],two=()=>2
    export const T=trait({at:origin(),speed:two(),mass:f32(two()),scale:1/2}),Sum=trait({value:0})
    export const read=system(world=>{
      world.query(T,Sum).each((t,sum)=>{sum.value+=t.at.$0+t.at.read()[1]+t.speed+t.mass+t.scale})
    })
    export const both=system(world=>{
      const all=world.query(T)
      world.query(Sum).each(sum=>{
        all.each(t=>{sum.value+=t.speed})
        all.each(({at})=>{sum.value+=at.$1})
      })
    })
  `);
  const world = core.createWorld();
  const entity = world.spawn(app.T, app.Sum);
  app.read(world);
  expect(entity.get(app.Sum).value).toBe(11.5);
  app.both(world);
  expect(entity.get(app.Sum).value).toBe(17.5);
  world.destroy();
});

it('writes to fields that turn out to hold a tuple or an object', async () => {
  const app = await compile(`
    import {system,trait} from 'koota'
    const origin=()=>[0,0],maker=()=>()=>({n:0,read(){return ++this.n}})
    export const T=trait({at:origin(),box:maker(),late:null})
    const poke=at=>{at.set(0,7)}
    export const move=system(world=>{
      world.query(T).each(t=>{poke(t.at)})
      world.query(T).each(t=>{t.box.read()})
      world.query(T).each(t=>{t.late.n++})
      world.query(T).each(({at})=>{at.set(1,5)})
      world.query(T).each(t=>{t.at.$1+=t.at.$0})
    })
  `);
  const world = core.createWorld();
  const entity = world.spawn(app.T({ late: { n: 1 } }));
  app.move(world);
  expect(entity.get(app.T).at).toEqual([7, 12]);
  expect(entity.get(app.T).box.n).toBe(1);
  expect(entity.get(app.T).late.n).toBe(2);
  world.destroy();
});

it('writes to a record through helpers, arguments and closures', async () => {
  const app = await compile(`
    import {system,trait,f32} from 'koota'
    export const P=trait({x:1,xy:f32([0,0])})
    const bump=p=>{p.x++}
    function first(){arguments[0].x++}
    function late(p,to=arguments[0].x++){}
    const poke=xy=>{xy.set(0,xy.$0+1)}
    export const move=system(world=>{
      world.query(P).each(bump)
      world.query(P).each(first)
      world.query(P).each(late)
      world.query(P).each((...all)=>{all[0].x++})
      world.query(P).each(p=>{[0].forEach(()=>{p.x++})})
      world.query(P).each(({xy})=>{xy.set(1,5)})
      world.query(P).each(p=>{poke(p.xy)})
    })
  `);
  const world = core.createWorld();
  const entity = world.spawn(app.P);
  app.move(world);
  expect(entity.get(app.P)).toEqual({ x: 6, xy: [1, 5] });
  world.destroy();
});

it('writes to a record across aliases, function calls and returned views', async () => {
  const app = await compile(`
    import {system,trait,f32} from 'koota'
    export const P=trait({x:1,xy:f32([0,0])}).setStorage('table')
    const update=p=>{ p.x++ }
    export const move=system(world=>{
      world.query(P).each(p=>{const ref=p;ref.x++})
      world.query(P).each(p=>update(p))
      world.query(P).each(p=>{p.xy.$0+=p.x})
      return world.query(P).each(p=>p.x)
    })
  `);
  const world = core.createWorld();
  const e = world.spawn(app.P);
  app.move(world).each((p: { x: number }) => {
    p.x++;
  });
  expect(e.get(app.P)).toEqual({ x: 4, xy: [3, 0] });
  world.destroy();
});

it('runs functions typed to take a World', async () => {
  const source = `
    import {type World, createWorld, trait} from 'koota'
    export const P=trait({x:1}), V=trait({x:2})
    export const world=createWorld()
    world.spawn(P, V)
    // A function declaration can run before the statements ahead of it.
    export const early=move(world)
    export function move(world: World) {
      let total=0
      world.query(P, V).each((p, v)=>{ p.x+=v.x; total+=p.x })
      return total
    }
    export const twice=(world: World)=>{ world.query(P, V).each((p, v)=>{ p.x+=v.x*2 }) }
    export function untyped(game: { query: World['query'] }) { return game.query(P, V).length }
  `;
  const results = [];
  for (const optimize of [false, true]) {
    const app = await compile(source, undefined, optimize);
    const changes: number[] = [];
    app.world.onChange(app.V, () => changes.push(1));
    app.twice(app.world);
    results.push([app.early, app.move(app.world), app.untyped(app.world), changes.length]);
    app.world.destroy();
  }
  expect(results[0]).toEqual([3, 9, 1, 0]);
  expect(results[1]).toEqual(results[0]);
});

it('reads and writes elements of long tuples', async () => {
  const source = `
    import {system,trait,f32,i32,Self} from 'koota'
    export const P=trait({wide:f32([0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19]),made:i32(Array(40).fill(7))})
    export const step=system(world=>{
      const results=[]
      world.query(P,Self).each((p,e)=>{
        const last=e.get(P).wide[19]
        p.wide.set(19,last+100)
        p.made.set(39,8)
        results.push(last,e.get(P).wide[19],e.get(P).made[39])
      })
      return results
    })
  `;
  for (const enabled of [false, true]) {
    const app = await compile(source, undefined, enabled);
    const world = core.createWorld();
    world.spawn(app.P);
    expect(app.step(world)).toEqual([19, 119, 8]);
    world.destroy();
  }
});

it('reads and writes tuple elements by index', async () => {
  const source = `
    import {system,trait,f32,createChanged} from 'koota'
    const X=0, LAST=19
    export const P=trait({xy:f32([1,2]),wide:f32([0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19])})
    export const V=trait({xy:[3,4]})
    const Changed=createChanged()
    export const step=system(world=>{
      world.query(Changed(P)).length
      const results=[]
      world.query(P,V).each((p,{xy:v})=>{
        const a=p.xy, {wide}=p
        a.set(0,a.at(0)+v.at(1))
        p.xy.set(1, p.xy.at(1) * 2)
        wide.set(19,wide.at(18)+p.wide.at(0))
        results.push(a.at(0),a.at(1),wide.at(19),a.set(1,a.at(1)))
        for(let i=0;i<2;i++) a.set(i,a.at(i)+1)
        for(let i=LAST;i>=18;i--) wide.set(i,wide.at(i)+a.at(X))
        for(let i=0;i<=2;i++) if(i<2) a.set(i,a.at(i))
        let j=0
        for(;j<2;j++) a.set(j,a.at(j))
        results.push(wide.at(LAST))
        try{a.at(2)}catch{results.push('outside')}
      })
      results.push(world.query(Changed(P)).length)
      return results
    })
  `;
  for (const enabled of [false, true]) {
    const app = await compile(source, undefined, enabled);
    const world = core.createWorld();
    const entity = world.spawn(app.P, app.V);
    expect(app.step(world)).toEqual([5, 4, 18, undefined, 24, 'outside', 1]);
    expect(entity.get(app.P).xy).toEqual([6, 5]);
    world.destroy();
  }
});

it('selects from a query wherever the selection is written', async () => {
  const source = `
    import {system,trait,relation,Row,Archetype,R,Global} from 'koota'
    export const P=trait({x:1}), V=trait({x:2}), Far=trait().setStorage('sparse')
    export const Time=trait({delta:2}), Near=relation({exclusive:true})
    export const read=system((world,list,T)=>{
      const moving=world.query(P)
      const rows=moving.select(Archetype,Row)
      const found=[]
      for(const entity of list){
        const [table,row]=rows.get(entity)
        found.push(row,table.entities[row]===entity)
        found.push(moving.select(V).get(entity).x)
        found.push(world.query(P,V).select(P,R(V)).get(entity).length)
        found.push(moving.select(T).get(entity).x)
      }
      return found
    })
    export const write=system((world,list)=>{
      for(const entity of list) world.query(P).select(P).get(entity).x+=10
      const totals=[]
      world.query(P,V).select(V,Global(Time)).each((v,{delta})=>{totals.push(v.x*delta)})
      world.query(P,V).select(V).each(v=>{v.x++})
      world.query(P,V).select(V).each(v=>{v.x*=2})
      world.query(Near('*'),P).select(Near('*'),P).each((target,p)=>{totals.push(list.indexOf(target),p.x)})
      const walked=world.query(P).select(P).each(p=>{p.x--})
      return [totals,world.query(P).select(V).length,world.query(P).select(P)===walked,world.query(P).select(P)===world.query(P).select(P)]
    })
  `;
  const results = [];
  for (const enabled of [false, true]) {
    const app = await compile(source, undefined, enabled);
    const found: unknown[] = [];
    for (const world of [core.createWorld(), core.createWorld()]) {
      world.add(app.Time);
      const list = Array.from({ length: 5 }, (_, i) =>
        world.spawn(app.P({ x: i }), app.V({ x: i * 2 }))
      );
      const step = () => {
        found.push(
          app.read(world, list, app.V),
          app.write(world, list),
          app.read(world, list, app.P)
        );
        found.push(list.map((entity) => [entity.get(app.P), entity.get(app.V)]));
      };
      step();
      // The rows move to other tables, and a table that was empty fills.
      list[1].add(app.Near(list[0]), app.Far);
      list[3].add(core.trait({ y: 1 }));
      step();
      const [gone] = list.splice(0, 1);
      gone.destroy();
      step();
      world.reset();
      world.add(app.Time);
      list.splice(0, 5, world.spawn(app.V, app.P));
      step();
      world.destroy();
    }
    results.push(found);
  }
  expect(results[1]).toEqual(results[0]);
});

it('walks records, tuples and world traits', async () => {
  const source = `
    import {system,trait,f32,Global,R} from 'koota'
    const two=()=>[0,0]
    export const P=trait({x:0,y:0,xy:f32(two())}), V=trait({x:1,y:2}), Tag=trait()
    export const Time=trait({delta:2}), Total=trait({moved:0})
    export const step=system(world=>{
      world.query(P,R(V,Global(Time)),Global(Total)).each((p,v,{delta},total)=>{
        if(v.x>4) return
        p.x+=v.x*delta
        p.y=p.x+v.y
        p.xy.$1+=p.xy.at(0)+1
        p.xy.$0=v.x
        total.moved++
      })
      world.query(P,Tag,V).each(({y},{x})=>{if(y>x) world.set(Total,{moved:world.get(Total).moved+1})})
      world.query(P,Tag,V).each(p=>{p.y-=1})
      world.query(P,R(V)).each(({xy:own},v)=>{
        const kept=own
        const {$0:first,$1:second}=kept
        own.$0=second+v.x
        kept.$1=first
      })
      return world.get(Total).moved
    })
  `;
  const results = [];
  for (const enabled of [false, true]) {
    const app = await compile(source, undefined, enabled);
    const world = core.createWorld();
    world.add(app.Time, app.Total);
    const entities = [];
    for (let i = 0; i < 6; i++) {
      const velocity = app.V({ x: i, y: i });
      entities.push(i % 2 ? world.spawn(app.P, velocity) : world.spawn(app.P, app.Tag, velocity));
    }
    const counts = [app.step(world), app.step(world)];
    let changes = 0;
    world.onChange(app.P, () => changes++);
    counts.push(app.step(world));
    results.push([counts, changes, entities.map((entity) => entity.get(app.P))]);
    world.destroy();
  }
  expect(results[0][1]).toBe(14);
  expect(results[1]).toEqual(results[0]);
});

it('copies whole tuples', async () => {
  const source = `
    import {system,trait,f32} from 'koota'
    import {zero} from 'vectors'
    export const P=trait({at:[1,2,3],to:zero(),typed:f32([0,0,0])}), V=trait({by:[1,1,1]})
    const pair=[0,0]
    const scale=(out,from,by)=>{for(let i=0;i<out.length;i++) out[i]=from[i]*by; return out}
    export const step=system((world,given)=>{
      const out=[0,0,0], by=[0,0,0], into=given, kept=[]
      let loose=[0,0,0]
      world.query(P,V).each(({at,to,typed},v)=>{
        at.read(out)
        v.by.read(by)
        at.write(scale(out,out,by[0]+1))
        typed.write(at.read())
        to.write(scale(pair,to.read(pair),2))
        to.$0+=1
        kept.push(typed.read(),to.read())
      })
      world.query(P).each(p=>{kept.push(p.at.read(into))})
      world.query(P).each(p=>{loose=p.at.read(loose).slice()})
      return [kept,out,by,pair,loose]
    })
    export const short=system(world=>{
      world.query(P).each(p=>{p.at.write([1,2])})
    })
  `;
  const results = [];
  for (const enabled of [false, true]) {
    const app = await compile(source, undefined, enabled);
    const world = core.createWorld();
    const entities = [1, 2, 3].map((i) =>
      world.spawn(app.P({ to: [i, i] }), app.V({ by: [i, 0, 0] }))
    );
    const steps = [app.step(world, [0, 0, 0])];
    // A read that is given no array makes one for each row.
    steps.push(app.step(world, undefined));
    expect(() => app.short(world)).toThrow('[TUPLE_LENGTH]');
    results.push([steps, entities.map((entity) => entity.get(app.P))]);
    world.destroy();
  }
  expect(results[1]).toEqual(results[0]);
});

it('rejects writes to a record its query only reads', async () => {
  const source = `
    import {system,trait,R} from 'koota'
    export const P=trait({x:0,at:[0,0]})
    export const value=system(world=>{world.query(R(P)).each(p=>{p.x=1})})
    export const element=system(world=>{world.query(R(P)).each(p=>{p.at.$0+=1})})
    export const whole=system(world=>{world.query(R(P)).each(p=>{p.at.write([1,1])})})
    export const read=system(world=>{let sum=0; world.query(R(P)).each(p=>{sum+=p.x+p.at.$1}); return sum})
  `;
  const results = [];
  for (const enabled of [false, true]) {
    const app = await compile(source, undefined, enabled);
    const world = core.createWorld();
    const entity = world.spawn(app.P({ x: 2, at: [3, 4] }));
    const outcomes = ['value', 'element', 'whole', 'read'].map((name) => {
      try {
        return app[name](world);
      } catch (error) {
        return (error as Error).name;
      }
    });
    results.push([outcomes, entity.get(app.P)]);
    world.destroy();
  }
  expect(results[0][1]).toEqual({ x: 2, at: [3, 4] });
  expect(results[1]).toEqual(results[0]);
});

it('walks the entities in a state', async () => {
  const source = `
    import {system,trait,machine,Not,Self,R} from 'koota'
    export const P=trait({x:0}), V=trait({x:1}), Far=trait()
    export const Idle=trait(), Walking=trait(), Crossing=trait()
    export const Locomotion=machine({states:{Idle,Walking,Crossing},initial:Idle})
    export const step=system(world=>{
      let walked=0
      world.query(Walking,P,R(V),Self).each((p,v,entity)=>{
        if(v.x===3) return
        p.x+=v.x
        walked++
        if(p.x>200) Locomotion.enter(entity,Crossing)
      })
      world.query(P,Not(Walking)).each(p=>{p.x-=1})
      world.query(Locomotion,P,Far).each(p=>{p.x+=0.5})
      const crossing=world.query(Crossing,P)
      crossing.each(p=>{p.x+=0.25})
      crossing.select(P).each(p=>{p.x+=0.125})
      return walked
    })
  `;
  const results = [];
  for (const enabled of [false, true]) {
    const app = await compile(source, undefined, enabled);
    const { Idle, Walking, Crossing, Locomotion } = app;
    const world = core.createWorld();
    const entities: core.Entity[] = [];
    // A stretch in one state, a stretch in another and a mix of all.
    for (let i = 0; i < 150; i++) {
      const inState = i < 32 ? Idle : i < 96 ? Walking : [Idle, Walking, Crossing][i % 3];
      const traits = [app.P({ x: i }), app.V({ x: i % 5 }), inState];
      entities.push(world.spawn(...traits, ...(i % 7 ? [] : [app.Far])));
    }
    world.spawn(app.P);
    const walked = [];
    for (let n = 0; n < 4; n++) {
      walked.push(app.step(world));
      // The next step finds other rows in each state, some of them moved by the row that left.
      entities[10 * n + 3].destroy();
      Locomotion.enter(entities[n + 5], Walking);
      Locomotion.enter(entities[40 + n], Crossing);
    }
    const left = entities.filter((entity) => entity.isAlive());
    const states = ['Idle', 'Walking', 'Crossing'];
    const stateOf = (entity: core.Entity) => states.find((name) => entity.has(app[name]));
    results.push([walked, left.map((entity) => [entity.get(app.P), stateOf(entity)])]);
    world.destroy();
  }
  expect(results[1]).toEqual(results[0]);
});

it('asks an entity for its traits inside a walk', async () => {
  const source = `
    import {system,trait,machine,Self} from 'koota'
    export const P=trait({x:0}), Health=trait({hp:1}), Tag=trait(), Unused=trait()
    export const Pinned=trait().setStorage('sparse')
    export const Idle=trait(), Walking=trait()
    export const Locomotion=machine({states:{Idle,Walking},initial:Idle})
    export const step=system(world=>{
      world.query(P,Self).each((p,entity)=>{
        if(entity.has(Walking)||entity.has(Unused)) p.x+=1
        if(entity.has(Health)) p.x+=10
        if(!entity.has(Tag)) p.x+=100
        if(entity.has(Locomotion)&&!entity.has(Pinned)) {
          entity.add(Pinned)
          Locomotion.enter(entity,Walking)
          if(!entity.has(Pinned)&&entity.has(Idle)) p.x+=1000
        }
      })
      world.query(Walking,P,Self).each((p,entity)=>{ if(entity.has(Health)&&entity.has(Pinned)) p.x+=0.5 })
      world.query(P,Self).each((p,entity)=>{ const other=entity; if(other.has(Tag)) p.x+=0.25 })
    })
  `;
  const results = [];
  for (const enabled of [false, true]) {
    const app = await compile(source, undefined, enabled);
    const world = core.createWorld();
    const entities: core.Entity[] = [];
    for (let i = 0; i < 100; i++) {
      const entity = world.spawn(app.P);
      if (i % 2) entity.add(app.Health);
      if (i % 3) entity.add(app.Tag);
      if (i % 5) entity.add(app.Locomotion);
      entities.push(entity);
    }
    for (let n = 0; n < 3; n++) {
      app.step(world);
      entities[n].remove(app.Health, app.Tag, app.Pinned);
      entities[n + 50].add(app.Unused);
      entities[n + 20].destroy();
    }
    results.push(entities.map((entity) => entity.isAlive() && entity.get(app.P)));
    world.destroy();
  }
  expect(results[1]).toEqual(results[0]);
});

it('walks with the entity, off a kept view and with a running total', async () => {
  const source = `
    import {system,trait,Self,R} from 'koota'
    export const P=trait({x:0,xy:[1,2]}), V=trait({x:1,y:2}), Far=trait()
    export const step=system(world=>{
      let sum=0
      let rows=0
      world.query(P,Self,R(V)).each((p,entity,v)=>{
        const {y}=entity.get(V)
        p.x+=entity.get(V).x+y+entity.get(P).xy[1]+v.x
        if(p.x>40&&!entity.has(Far)) entity.add(Far)
        sum+=p.x
      })
      const moving=world.query(P,R(V))
      moving.each((p,v)=>{ sum+=v.x; rows++ })
      const same=moving.select(P).each(p=>{ p.xy.$0+=rows })
      try { moving.each(p=>{ sum-=1; if(p.x>60) throw new Error('far') }) } catch {}
      return [sum,rows,same!==moving]
    })
  `;
  const results = [];
  for (const enabled of [false, true]) {
    const app = await compile(source, undefined, enabled);
    const world = core.createWorld();
    const entities = [];
    for (let i = 0; i < 6; i++) entities.push(world.spawn(app.P, app.V({ x: i, y: i })));
    const steps = [];
    for (let n = 0; n < 6; n++) steps.push(app.step(world));
    results.push([steps, entities.map((entity) => [entity.get(app.P), entity.has(app.Far)])]);
    world.destroy();
  }
  expect(results[1]).toEqual(results[0]);
});

it('walks the same rows while its body spawns, removes and destroys', async () => {
  const source = `
    import {system,trait,f32} from 'koota'
    export const P=trait({x:f32(0),y:0}), V=trait({x:1}), Tag=trait()
    const grow=(world,n)=>{for(let i=0;i<n;i++) world.spawn(P({x:100}),V)}
    export const step=system((world,doomed)=>{
      let sum=0
      world.query(P,V).each((p,v)=>{
        p.x+=v.x
        if(p.x===3) grow(world,5000)
        if(p.x===4) { doomed.destroy(); world.query(Tag).remove(Tag) }
        p.y+=p.x
        sum+=p.x
      })
      return sum
    })
  `;
  const results = [];
  for (const enabled of [false, true]) {
    const app = await compile(source, undefined, enabled);
    const world = core.createWorld();
    const entities: core.Entity[] = [];
    for (let i = 0; i < 40; i++) {
      const position = app.P({ x: i % 5 });
      entities.push(i % 2 ? world.spawn(position, app.V) : world.spawn(position, app.V, app.Tag));
    }
    const sums = [7, 8, 9].map((doomed) => app.step(world, entities[doomed]));
    const records = entities.map((entity) => entity.isAlive() && entity.get(app.P));
    results.push([sums, world.query(app.P).length, records]);
    world.destroy();
  }
  expect(results[0][1]).toBeGreaterThan(5000);
  expect(results[1]).toEqual(results[0]);
});

it('runs commands that end a row', async () => {
  const source = `
    import {system,trait,Self,R} from 'koota'
    export const P=trait({x:0,xy:[1,2]}), V=trait({x:1}), Life=trait({age:0,max:3})
    export const Hot=trait(), Done=trait(), Born=trait(), Wide=trait()
    export const step=system((world,log)=>{
      world.query(Life,Self).each((life,entity)=>{
        life.age+=1
        if(life.age>=life.max) entity.destroy()
      })
      world.query(P,R(V),Hot,Self).each((p,{x},entity)=>{
        const next=p.x+x
        p.x=next
        if(next<6) p.xy.$0+=1
        else { log.push(next); entity.remove(Hot); world.spawn(P({x:next-x}),Born) }
      })
      world.query(P,Self).each((p,entity)=>{
        p.x+=0.5
        if(p.x>4) entity.add(Done)
        else entity.remove(Done)
      })
      world.query(P,Born,Self).each((p,entity)=>{
        p.x+=0.25
        if(p.x>3) { if(p.x>100) return; entity.remove(Born) }
      })
    })
  `;
  const results = [];
  for (const enabled of [false, true]) {
    const app = await compile(source, undefined, enabled);
    const world = core.createWorld();
    const events: unknown[] = [];
    world.onRemove(app.Life, (entity) => events.push(['life', entity.id()]));
    world.onRemove(app.Hot, (entity) => events.push(['hot', entity.id()]));
    world.onAdd(app.Born, (entity) => events.push(['born', entity.id(), entity.get(app.P)]));
    const entities: core.Entity[] = [];
    // Rows that leave lie first, last and side by side, in two tables.
    for (let i = 0; i < 80; i++) {
      const life = app.Life({ max: 1 + ((i * 7) % 5) });
      entities.push(i % 9 ? world.spawn(life) : world.spawn(life, app.Wide));
      const position = app.P({ x: i % 6 });
      const speed = app.V({ x: 1 + (i % 3) });
      entities.push(
        i % 4
          ? world.spawn(position, speed, app.Hot)
          : world.spawn(position, speed, app.Hot, app.Wide)
      );
    }
    const log: number[] = [];
    for (let n = 0; n < 6; n++) app.step(world, log);
    const born = world.query(app.Born).length;
    const records = world.query(app.P).map((entity) => [entity.get(app.P), entity.has(app.Done)]);
    results.push([log, events, born, entities.map((entity) => entity.isAlive()), records]);
    world.destroy();
  }
  // The branches ran.
  expect(results[0][0]).not.toEqual([]);
  expect(results[1]).toEqual(results[0]);
});

it('walks with a callback that is one expression', async () => {
  const app = await compile(
    `
    import {system, type Entity} from 'koota'
    import {Position, Velocity} from './traits'
    export {Position, Velocity}
    let leader: Entity
    export const step = system((world) => {
      world.query(Position, Velocity).each((p, v) => p.x += v.x)
    })
    export const follow = system((world, entity: Entity) => {
      leader = entity
      world.query(Position).each((p) => p.x = leader.get(Velocity)!.x)
    })
  `,
    `
    import {trait} from 'koota'
    export const Position = trait({x: 0})
    export const Velocity = trait({x: 2})
  `
  );
  const world = core.createWorld();
  const entity = world.spawn(app.Position, app.Velocity);
  app.step(world);
  expect(entity.get(app.Position)).toEqual({ x: 2 });
  app.follow(world, world.spawn(app.Velocity({ x: 5 })));
  expect(entity.get(app.Position)).toEqual({ x: 5 });
  world.destroy();
});

it('runs the same with any optimization turned off', async () => {
  const source = `
    import {system,trait,relation,identifier} from 'koota'
    export const P=trait({x:0,xy:[0,0]}), V=trait({x:1}), Likes=relation(), Name=identifier()
    export const step=system((world,other)=>{
      let sum=0
      world.query(P,V).each((p,v)=>{ p.x+=v.x; p.xy.set(0,p.xy.at(1)+1); sum+=p.x })
      world.query(P,V).forEach(entity=>{ sum+=entity.get(V).x })
      world.query(V).each(v=>{ v.x+=0 })
      sum+=world.query(P).select(V).length
      sum+=other.get(P).x+world.query(Likes(other)).length+world.lookupAll(Name('a')).length
      world.spawn(P({x:1}),V)
      return sum
    })
  `;
  const names = [
    'queries',
    'reads',
    'callbacks',
    'entities',
    'spawns',
    'targets',
    'lookups',
    'tuples',
    'columns',
  ];
  const run = async (optimize: Parameters<typeof compile>[2]) => {
    const app = await compile(source, undefined, optimize);
    const world = core.createWorld();
    const other = world.spawn(app.P({ x: 5 }), app.V);
    world.spawn(app.P, app.V, app.Likes(other));
    const sums = [app.step(world, other), app.step(world, other), app.step(world, other)];
    world.destroy();
    return sums;
  };
  const plain = await run(false);
  expect(await run({})).toEqual(plain);
  for (const name of names) {
    const options = name === 'reads' ? { queries: { reads: false } } : { [name]: false };
    expect(await run(options), name).toEqual(plain);
  }
});

it('gives nested walks the results of their callbacks', async () => {
  const app = await compile(`
    import {f32,R,Self,system,trait} from 'koota'
    export const Position=trait({x:0}), Velocity=trait({x:f32(0)}), Mass=trait({value:1})
    export const pull=system(world=>{
      const bodies=world.query(R(Position,Mass))
      world.query(R(Position),Velocity).each((position,velocity)=>{
        let sum=0
        bodies.each((other,mass)=>{
          if(other.x===position.x) return
          sum+=(other.x-position.x)*mass.value
        })
        velocity.x+=sum/bodies.length
      })
    })
    export const fill=system(world=>{
      const bodies=world.query(R(Position,Mass))
      world.query(Velocity,Self).each((velocity,self)=>{
        bodies.each((other,mass)=>{
          velocity.x=velocity.x+other.x*mass.value
          if(velocity.x>10) self.set(Velocity,{x:0})
        })
      })
    })
  `);
  const world = core.createWorld();
  const entities = [0, 2, 6].map((x) => world.spawn(app.Position({ x }), app.Velocity, app.Mass));
  const speeds = () => entities.map((entity) => entity.get(app.Velocity)!.x);
  app.pull(world);
  app.pull(world);
  expect(speeds()).toEqual([16 / 3, 4 / 3, -20 / 3].map(Math.fround));
  for (const entity of entities) entity.set(app.Velocity, { x: 0 });
  app.fill(world);
  expect(speeds()).toEqual([8, 8, 8]);
  app.fill(world);
  // 8 + 0 + 2 stays, and 6 more passes the limit.
  expect(speeds()).toEqual([0, 0, 0]);
  world.destroy();
});
