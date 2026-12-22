import { expect, it, vi } from 'vitest';
import { compileWith } from './compile';

// The output reads columns directly only where development checks are off, so each mode loads a
// copy of its own.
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
    const { app, code } = await compile(source, undefined, optimize);
    // One reader for each field that is read by entity, and none for the world's own trait.
    expect(code.match(/createFieldReader\(/g)?.length ?? 0).toBe(optimize ? 4 : 0);
    const world = core.createWorld();
    world.add(app.Clock);
    const attacker = world.spawn(app.Stats({ attack: 8 }));
    const target = world.spawn(app.Stats({ defense: 1 }), app.Target({ id: attacker }));
    expect(app.hit(world, attacker, target)).toBe(7);
    expect(() => app.block(world, target)).toThrow(TypeError);
    // The shield comes and goes until it leaves the tables, and is read the same throughout.
    for (let i = 0; i < 200; i++) {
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

it('reads fields in a typed module that has no query', async () => {
  const core = await import('@koota/core');
  const { app, code } = await compileWith(core)(`
    import {system, trait, type Entity} from 'koota'
    export const Stats=trait({attack:5})
    export const attack=system((world, entity: Entity)=>entity.get(Stats)!.attack)
  `);
  expect(code).toContain('createFieldReader(');
  const world = core.createWorld();
  expect(app.attack(world, world.spawn(app.Stats))).toBe(5);
  world.destroy();
});
