import * as core from '@koota/core';
import { expect, it } from 'vitest';
import { compileWith } from './compile';

const compile = compileWith(core);
const loops = (code: string) => code.match(/\.createArrayLoop\(/g)?.length ?? 0;

it('compiles loops that look elements up, wherever their table went', async () => {
  const { app, code } = await compile(
    `
    import {system, trait, f32, i32, R} from 'koota'
    import {largestOf} from './helpers'
    export const Cells=trait([{value:f32(1), next:f32(0), left:i32(0)}])
    export const Link=trait({to:i32(0), value:f32(1), sum:f32(0)})
    // In the system
    export const spread=system((world)=>{
      const cells=world.get(Cells)
      const {value, next, left}=cells.columns
      for (let i=0; i<cells.count; i++) next[i]=value[i]+value[left[i]]
    })
    // In a helper that is handed the table
    function total(cells){
      let sum=0
      for (let i=0; i<cells.count; i++) sum+=cells.columns.next[cells.columns.left[i]]
      return sum
    }
    export const measure=system((world)=>total(world.get(Cells)))
    // In a helper of another module that is handed the columns
    export const largest=system((world)=>{ const {columns, count}=world.get(Cells); return largestOf(columns, count) })
    // In a walk of the tables of a query
    export const gather=system((world)=>{
      for (const [link, {count}] of world.query(Link).tables())
        for (let row=0; row<count; row++) link.sum[row]=link.value[link.to[row]]*2
    })
  `,
    {
      'helpers.ts': `
        export function largestOf({next, left}, count){
          let largest=0
          for (let i=0; i<count; i++) largest=Math.max(largest, next[left[i]])
          return largest
        }`,
    }
  );
  expect(loops(code)).toBe(4);
  const world = core.createWorld();
  world.add(app.Cells);
  const cells = world.get(app.Cells) as any;
  cells.resize(1000);
  cells.columns.left.forEach((_: number, i: number, left: Int32Array) => (left[i] = i ? i - 1 : 0));
  for (let i = 0; i < 1000; i++) world.spawn(app.Link({ to: 999 - i, value: i }));
  for (let run = 1; run < 6; run++) {
    cells.columns.value.fill(run);
    app.spread(world);
    expect(app.measure(world)).toBe(2000 * run);
    expect(app.largest(world)).toBe(2 * run);
    app.gather(world);
  }
  expect(world.queryFirst(app.Link)!.get(app.Link)).toEqual({ to: 999, value: 0, sum: 1998 });

  // New arrays of a table that grows are followed.
  cells.resize(5000);
  for (let run = 0; run < 5; run++) app.spread(world);
  expect(cells.columns.next[4999]).toBe(1 + cells.columns.value[0]);
  world.destroy();
});

it('leaves a loop as written unless it only computes and looks elements up', async () => {
  const body = (loop: string) =>
    `export function f(a, b, n, g){ let s=0, last=-1; ${loop}; return [s, last] }`;
  const count = async (loop: string) =>
    loops((await compile(`import {trait} from 'koota'; export const T=trait(); ${body(loop)}`)).code);
  expect(await count('for (let i=0;i<n;i++) s+=a[b[i]]')).toBe(1);
  expect(
    await count('for (let i=n;i>0;i-=2){ const at=b[i]; if (at===0) continue; last=at; s+=a[at] }')
  ).toBe(1);
  // Appends to a list
  expect(await count('for (let i=0;i<n;i++) if (a[i]>0) b[s++]=i')).toBe(1);
  for (const loop of [
    // Takes each element where it counts to
    'for (let i=0;i<n;i++) a[i]+=b[i]*2',
    // Runs other code
    'for (let i=0;i<n;i++) s+=g(a[b[i]])',
    'for (let i=0;i<n;i++) s+=a[b[i]].x',
    'for (let i=0;i<n;i++) { const h=()=>i; s+=a[b[h()]] }',
    // Leaves early
    'for (let i=0;i<n;i++) if (a[b[i]]===1) return i',
    'for (let i=0;i<n;i++) { s+=a[b[i]]; if (s>9) break }',
    // Moves its own end or arrays
    'for (let i=0;i<n;i++) { s+=a[b[i]]; n-- }',
    'for (let i=0;i<n;i++) { s+=a[b[i]]; a=b }',
    // Writes in its header
    'for (let i=n++;i<9000;i++) s+=a[b[i]]',
    'for (let i=0;i<(n+=1);i++) s+=a[b[i]]',
    'for (let i=n++;i<9000;i++) { s+=a[b[i]]; if (s<0) n=0 }',
    // Replaces a column
    'for (let i=0;i<n;i++) { s+=a[b[i]]; a.x=1 }',
  ])
    expect(await count(loop), loop).toBe(0);
});

it('does the same as the code it was given for any arrays, bounds and values', async () => {
  const source = `
    import {trait} from 'koota'
    export const T=trait()
    const HALF=0.5
    export function sum(r, from, to, scale){ let s=0, last=-1; for (let i=from;i<to;i++){ const at=r.at[i]; if (at<0) continue; s+=r.v[at]*scale+HALF; last=i } return [s,last] }
    export function shift(r, from, to){ for (let i=from;i>to;i--) r.v[r.at[i]]=r.v[i]+1; return 0 }
    export function hop(r, from, to, by){ let k=by; for (let i=from;i<to;i+=3){ let j=0; while (j<3){ if (k>5) break; k+=r.at[r.at[i]&7]; j++ } if (k>99) k=0; if (r.at[i]===2) i++ } return k }
    export function nest(r, from, to){ let far=0; for (let i=from;i<to;i++) for (let d=0;d<4;d++){ const v=r.v[r.at[i]+d]; if (v>far) far=v; else r.v[i]=far } return far }
    export function count(r, from, to, by){ let missing; for (let i=from;i<to;i++) if (r.v[r.at[i]]===by) missing=i; return missing }
    export function drift(r, from, to, by){ let s=by; for (let i=from;i<to;i++){ if (i>5000) s-=0.25; r.v[r.at[i]]=s } return s }
    export function sink(r, from, to, by){ let s=by; for (let i=from;i<to;i++) s=r.v[r.at[i]]*-0; return s }
  `;
  const plain = (await compile(source, undefined, false)).app;
  const { app, code } = await compile(source);
  expect(loops(code)).toBe(7);
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 0x7fffffff) % n;
  const kinds = [Int32Array, Uint8Array, Float32Array, Float64Array, Array] as any[];
  const make = () => {
    const n = [9, 700, 6000, 9000][random(4)];
    // Some hold fractions, which make a total one partway.
    const share = [1, 10][random(2)];
    const v = kinds[random(5)].from({ length: n }, () => (random(9) - 2) / share);
    const at = kinds[random(5)].from({ length: n }, () => random(n + 2) - 1);
    // Both fields can be one array.
    return random(6) === 0 ? { v, at: v } : { v, at };
  };
  // An array also keeps what is written at no index of it, as a property.
  const clone = (array: any) => {
    const copied = Array.isArray(array) ? [] : array.slice();
    for (const key of Object.keys(array)) if (!(key in copied)) copied[key] = array[key];
    return copied;
  };
  const copy = ({ v, at }: any) => {
    const [a, b] = [clone(v), clone(at)];
    return v === at ? { v: a, at: a } : { v: a, at: b };
  };
  const bounds = [0, 1, 600, 4097, 8192, 2.5, -3, NaN, 9500, '700', null, undefined];
  const records = Array.from({ length: 5 }, make);
  const names = ['sum', 'shift', 'hop', 'nest', 'count', 'drift', 'sink'];
  const run = (f: () => unknown) => {
    try {
      return { value: f() };
    } catch (error) {
      return { error: (error as Error).constructor.name };
    }
  };
  for (let k = 0; k < 6000; k++) {
    if (random(200) === 0) records[random(5)] = make();
    const record = records[random(5)];
    const expected = copy(record);
    const [name, from, to] = [names[random(7)], bounds[random(12)], bounds[random(12)]];
    const by = [1, 0.1, -0, true, '2', undefined, 3, NaN, 2 ** 31 - 2, -(2 ** 31)][random(10)];
    const given = random(80) === 0 ? {} : undefined;
    const label = `${k} ${name} ${String(from)} ${String(to)} ${String(by)}`;
    expect(
      run(() => app[name](given ?? record, from, to, by)),
      label
    ).toEqual(run(() => plain[name](given ?? expected, from, to, by)));
    if (!Object.is(record.v.length, expected.v.length)) throw new Error(label);
    for (let i = 0; i < record.v.length; i++)
      if (!Object.is(record.v[i], expected.v[i])) throw new Error(`${label} at ${i}`);
    // A plain array can be written past its end.
    if (record.v.length > 9000) records[records.indexOf(record)] = make();
  }
}, 60000);

it('follows a number of another module that changes', async () => {
  const { app } = await compile(
    `
    import {trait} from 'koota'
    import {scale, setScale} from './scale'
    export const T=trait()
    export {setScale}
    export function sum(a, b){ let s=0; for (let i=0;i<1000;i++) s+=a[b[i]]*scale; return s }
  `,
    { 'scale.ts': 'export let scale=1; export const setScale=(to)=>{ scale=to }' }
  );
  const a = new Float32Array(1000).fill(1);
  const b = new Int32Array(1000);
  for (const scale of [1, 0.5, 1, 3]) {
    app.setScale(scale);
    for (let run = 0; run < 5; run++) expect(app.sum(a, b)).toBe(1000 * scale);
  }
});

it('does the same as written for what a loop can only tell when it runs', async () => {
  const outside = Array.from({ length: 34 }, (_, i) => 'v' + i);
  const source = `
    import {system, trait} from 'koota'
    export const Scale=trait({by:1})
    // A list that grows while it is walked, by an element or a getter that reads one
    export function grow(list, next){ const {items, head}=list; for (let i=0;i<head[0];i++){ const n=next[items[i]]; if (n>=0) items[head[0]++]=n } return head[0] }
    export function growBy(list, next){ for (let i=0;i<list.size;i++){ const n=next[list.items[i]]; if (n>=0) list.items[list.head[0]++]=n } return list.head[0] }
    export function count(a, b, n){ let s=0; for (let i=0;i<n;i++) s+=a[b[i]]; return s }
    export function all(a, b){ let s=0; for (let i=0;i<b.length;i++) s+=a[b[i]]; return s }
    export function pick(a, b, k, n){ let s=0; for (let i=0;i<(k, n);i++) s+=a[b[i]]; return s }
    export function many(a, b, v){ const [${outside.join()}]=v; let s=0; for (let i=0;i<1000;i++) s+=a[b[i]]*(${outside.join('+')}); return s }
    // A walk that reads its record inside the loop
    export const scale=system((world, a, b, out)=>{ world.query(Scale).each((record)=>{ for (let i=0;i<1000;i++) out[b[i]]+=a[b[i]]*record.by }) })
  `;
  const { app, code } = await compile(source);
  const plain = (await compile(source, undefined, false)).app;
  expect(loops(code)).toBeGreaterThan(3);
  const list = () => ({
    items: new Int32Array(8000).map((_, i) => i % 1000),
    head: new Int32Array(1),
    get size() {
      return this.head[0];
    },
  });
  // What is appended appends again
  const next = new Int32Array(1000).map((_, i) => (i < 900 ? i + 100 : -1));
  const a = new Float32Array(1000).fill(1);
  const b = new Int32Array(1000).map((_, i) => i);
  const values = outside.map((_, i) => (i < 30 ? 0 : 0.5));
  const results = (from: any, grown: ReturnType<typeof list>) => {
    const start = () => {
      grown.head[0] = 1000;
      return grown;
    };
    const cases = {
      kernel() {
        const world = core.createWorld();
        world.spawn(from.Scale({ by: 2 }));
        const out = new Float32Array(1000);
        from.scale(world, a, b, out);
        world.destroy();
        return out[999];
      },
      element: () => from.grow(start(), next),
      getter: () => from.growBy(start(), next),
      bigint: () => from.count(a, b, 1000n),
      length: () => from.all(a, b),
      sequence: () => from.pick(a, b, 1000, 600),
      many: () => from.many(a, b, values),
    };
    return Object.entries(cases).map(([name, run]) => {
      try {
        return [name, run()];
      } catch (error) {
        return [name, String(error)];
      }
    });
  };
  const [compiled, written] = [list(), list()];
  for (let run = 0; run < 6; run++) expect(results(app, compiled)).toEqual(results(plain, written));
});

it('lets go of arrays that nothing else holds', async () => {
  const { setFlagsFromString } = await import('node:v8');
  const { runInNewContext } = await import('node:vm');
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc');
  const { app } = await compile(`
    import {trait} from 'koota'
    export const T=trait()
    export function sum(a, b, n){ let s=0; for (let i=0;i<n;i++) s+=a[b[i]]; return s }
  `);
  const held = new Int32Array(1000);
  const refs = Array.from({ length: 4 }, () => {
    const a = new Float64Array(1000).fill(1);
    for (let run = 0; run < 5; run++) expect(app.sum(a, held, 1000)).toBe(1000);
    return new WeakRef(a);
  });
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    gc();
  }
  expect(refs.filter((ref) => ref.deref()).length).toBe(0);
});
