import * as core from '@koota/core';
import { expect, it } from 'vitest';
import { compileWith } from './compile';

const compile = compileWith(core);
const on = { loops: true };
const loops = (code: string) => code.match(/\.createArrayLoop\(/g)?.length ?? 0;

// Code for a set of arrays is made once a loop has gone over them often, so each test runs its
// loops for long enough to get there and compares them with the same loops as written.

it('steps a grid whose rows hold their neighbors', async () => {
  const source = `
    import {system, trait, f32, i32} from 'koota'
    import {listWarm} from './warm'
    export const Cell=trait({heat:f32(0), next:f32(0), left:i32(0), up:i32(0)})
    const RATE=0.25
    export const spread=system((world)=>{
      for (const [cell, {count}] of world.query(Cell).tables()) {
        const {heat, next, left, up}=cell
        for (let row=0; row<count; row++) next[row]=heat[row]+(heat[left[row]]+heat[up[row]]-heat[row]*2)*RATE
        for (let row=0; row<count; row++) heat[row]=next[row]
      }
    })
    export const warm=system((world, list, limit)=>{
      let size=0
      for (const [cell, {count}] of world.query(Cell).tables()) size=listWarm(cell, count, list, limit)
      return size
    })
  `;
  // A helper that names Koota for a type alone
  const files = {
    'warm.ts': `
      import type {Trait} from 'koota'
      export type Known=Trait
      export function listWarm({heat, left}, count: number, list: Int32Array, limit: number){
        let size=0
        for (let row=0; row<count; row++) if (heat[left[row]]>limit) list[size++]=row
        return size
      }`,
  };
  const simulate = ({ app }: Awaited<ReturnType<typeof compile>>) => {
    const world = core.createWorld();
    const seen: unknown[] = [];
    // The second round adds cells, so the columns are replaced by longer ones.
    for (const [first, count, steps] of [
      [0, 40_000, 450],
      [40_000, 90_000, 200],
    ]) {
      for (let i = first; i < count; i++)
        world.spawn(app.Cell({ heat: i % 7, left: i && i - 1, up: Math.max(0, i - 200) }));
      const list = new Int32Array(count);
      for (let step = 0; step < steps; step++) app.spread(world);
      for (let step = 0; step < steps; step++) app.warm(world, list, 2.9);
      seen.push(app.warm(world, list, 2.9), list, app.warm(world, list, 3));
      seen.push((world.query(app.Cell).tables()[0][0] as any).heat.slice(0, count));
    }
    world.destroy();
    return seen;
  };
  const compiled = await compile(source, files, on);
  // The loop that only copies is as fast where it stands.
  expect(loops(compiled.code)).toBe(2);
  expect(simulate(compiled)).toEqual(simulate(await compile(source, files, false)));
});

it('follows what changes from one run of a loop to the next', async () => {
  const source = `
    import {trait} from 'koota'
    import {scale, setScale} from './scale'
    export const Any=trait()
    export {setScale}
    export function sum(to, from, at, total){
      for (let i=0; i<at.length; i++){ total+=from[at[i]]*scale; to[i]=total }
      return total
    }
    export function smooth(to, from, at, stats){
      for (let i=0; i<at.length; i++){ to[i]=from[at[i]]*stats.weight; stats.count++ }
      return stats.count
    }
  `;
  const files = {
    'scale.ts': 'export let scale=1; export const setScale=(to: number)=>{ scale=to }',
  };
  const run = ({ app }: Awaited<ReturnType<typeof compile>>) => {
    const length = 50_000;
    const from = new Float64Array(length).map((_, i) => i % 5);
    const at = new Int32Array(length).map((_, i) => (i * 7) % length);
    const to = new Float64Array(length);
    const stats = { weight: 0.5, count: 0 };
    const seen: unknown[] = [];
    for (let i = 0; i < 350; i++) app.sum(to, from, at, 0);
    for (const scale of [1, 0.5, 1]) {
      app.setScale(scale);
      seen.push(app.sum(to, from, at, 0), app.sum(to, from, at, 0.1), to.slice());
    }
    // Elements that start as whole numbers and hold a fraction halfway through
    from[at[30_000]] = 0.3;
    seen.push(app.sum(to, from, at, 0), to.slice());
    for (let i = 0; i < 100; i++) {
      stats.weight = i / 4;
      app.smooth(to, from, at, stats);
    }
    return [...seen, to, stats];
  };
  expect(run(await compile(source, files, on))).toEqual(run(await compile(source, files, false)));
});

it('leaves a loop as written when it does more than compute or gains nothing', async () => {
  const count = async (
    loop: string,
    koota = `import {trait} from 'koota'; export const T=trait();`
  ) =>
    loops(
      (await compile(`${koota} export function f(a, b, n, g){ let s=0; ${loop}; return s }`, {}, on))
        .code
    );
  expect(await count('for (let i=0;i<n;i++) a[b[i]]=i')).toBe(1);
  for (const loop of [
    // Takes each element where it counts to
    'for (let i=0;i<n;i++) a[i]+=b[i]*2',
    // Writes no elements
    'for (let i=0;i<n;i++) s+=a[b[i]]',
    // Runs other code
    'for (let i=0;i<n;i++) a[b[i]]=g(i)',
    // Leaves early
    'for (let i=0;i<n;i++) { if (a[b[i]]===1) break; a[b[i]]=1 }',
    // Moves its own end
    'for (let i=0;i<n;i++) if (a[b[i]]++>3) n--',
  ])
    expect(await count(loop), loop).toBe(0);
  // A module that has nothing to do with Koota
  expect(await count('for (let i=0;i<n;i++) a[b[i]]=i', '')).toBe(0);
});
