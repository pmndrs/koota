import { expect, it, vi } from 'vitest';
import { compileWith } from './compile';

const source = `
  import {system, trait, identifier, relation} from 'koota'
  import {Slot, taken} from './traits'
  export {Slot}
  export const PartOf=relation({exclusive:true}), Price=trait({value:1})
  export const Team=identifier({exclusive:false}), Id=identifier()
  export const Seat=identifier({exclusive:false, scope:PartOf})
  export const count=system((world, key)=>world.lookupAll(Team(key)).length)
  export const walk=system((world, key)=>{
    const seen=[]
    for (const entity of world.lookupAll(Team(key))) seen.push(entity)
    return seen
  })
  export const indexed=system((world, key)=>{
    const team=world.lookupAll(Team(key)), seen=[]
    for (let i=0; i<team.length; i++) seen.push(team[i])
    return seen
  })
  export const methods=system((world, key, entity)=>{
    const team=world.lookupAll(Team(key))
    return [team.includes(entity), 'at '+team.indexOf(entity), team.map((one, i)=>['at '+i, one]), team.at(-1), team.slice()]
  })
  export const parts=system((world, key)=>{
    const [first, ...rest]=world.lookupAll(Team(key))
    return [first, rest, [...world.lookupAll(Team(key))]]
  })
  export const leave=system((world, key)=>{
    const team=world.lookupAll(Team(key)), before=team.length
    for (const entity of team) entity.remove(Team('*'))
    return ['had '+before, 'kept '+team.length, team[0], 'left '+world.lookupAll(Team(key)).length]
  })
  export const join=system((world, key, make)=>{
    const team=world.lookupAll(Team(key))
    for (const entity of team) make(key)
    return ['kept '+team.length, 'now '+world.lookupAll(Team(key)).length]
  })
  export const seats=system((world, key)=>world.lookupAll(Seat(key)).length)
  export const owner=system((world, key)=>world.lookupAll(Id(key))[0])
  export const slots=system((world, key)=>[world.lookupAll(Slot(key)).length, taken(world, key)])
  export const wrapped=(host, key)=>host.lookupAll(Team(key)).length
`;
const traits = `
  import {identifier} from 'koota'
  export const Slot=identifier({exclusive:false})
  export const taken=(world, key)=>world.lookupAll(Slot(key)).some((entity)=>entity!==undefined)
`;

it.each(['production', 'development'])('reads the owners of a key in %s', async (mode) => {
  vi.stubEnv('NODE_ENV', mode);
  vi.resetModules();
  const core = await import('@koota/core');
  const compile = compileWith(core);
  const play = async (optimize: boolean) => {
    const { app, code } = await compile(source, traits, optimize);
    expect(code.includes('.lookupAll(')).toBe(!optimize);
    const world = core.createWorld();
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
    const look = (...keys: unknown[]) => {
      for (const key of keys) {
        for (const name of ['walk', 'indexed', 'parts', 'owner']) {
          try {
            log.push(name, label(app[name](world, key)));
          } catch (error) {
            log.push(name, (error as Error).message);
          }
        }
        log.push(app.count(world, 'red'), app.seats(world, 1), app.slots(world, 1));
      }
      log.push(label(app.methods(world, 'red', spawned[1])));
    };
    look('red', 1, Number.NaN, undefined);
    const [a, b, c] = [1, 2, 3].map((id) => spawn(app.Team('red'), app.Id(id)));
    look('red', 3);
    // A key loses, gains and swaps owners between lookups.
    b.add(app.Team('blue'));
    look('red', 'blue');
    b.add(app.Team('red'));
    look('red', 'blue');
    a.destroy();
    look('red');
    // Owners come and go while the list is walked.
    log.push(label(app.join(world, 'red', (key: string) => spawn(app.Team(key)))));
    look('red');
    log.push(label(app.leave(world, 'red')));
    look('red');
    // A scoped key counts only at the root.
    const seat = spawn(app.Seat(1));
    spawn(app.Seat(1), app.Slot(1));
    look(1);
    seat.add(app.PartOf(c));
    look(1);
    world.reset();
    look('red');
    // Something else with a lookupAll method gets the pair as it is written.
    log.push(app.wrapped({ lookupAll: (pair: { target: string }) => pair.target }, 'four'));
    world.destroy();
    return log;
  };
  expect(await play(true)).toEqual(await play(false));
});

it('leaves a list alone that could be changed or kept by someone else', async () => {
  const core = await import('@koota/core');
  const { code } = await compileWith(core)(
    `
    import {system, identifier} from 'koota'
    export const Team=identifier({exclusive:false})
    export const a=system((world, key)=>world.lookupAll(Team(key)))
    export const b=system((world, key)=>world.lookupAll(Team(key)).sort())
    export const c=system((world, key, keep)=>keep(world.lookupAll(Team(key))))
    export const d=system((world, key)=>{ const team=world.lookupAll(Team(key)); team[0]=key; return team.length })
    export const e=system((world, key)=>{ const team=world.lookupAll(Team(key)); team.length=0; return team.length })
    export const f=system((world, key)=>{ const team=world.lookupAll(Team(key)); const other=team; other.pop(); return team.length })
    export const g=system((world, key)=>({...world.lookupAll(Team(key))}))
    export const h=system((world, key)=>world.lookupAll(Team(key)).map((one, i, team)=>team))
    export const i=system((world, key, how)=>world.lookupAll(Team(key))[how]())
    export const j=system((world, key, by)=>world.lookupAll(Team(key)).filter(by))
    export const k=system((world, key)=>world.lookupAll(key, Team(key)).length)
    export const l=system((world, key)=>world.lookupAll(...Team(key)).length)
  `,
    undefined,
    true
  );
  expect(code).not.toContain('createOwnersReader');
  expect(code.match(/\.lookupAll\(/g)).toHaveLength(12);
});
