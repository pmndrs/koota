import { describe, expect, it } from 'vitest';
import { checkExports } from '../src/build/codegen.ts';
import { checkAccess, extendsSchema, type ParamSchema, type Schema } from '../src/build/schema.ts';

const system = (...params: ParamSchema[]): Schema => ({
  traits: [],
  systems: [{ path: 'app::sim::step', name: 'step', file: 'sim.rs', params }],
});

const query = (
  terms: [access: 'read' | 'write', trait: string][],
  filters: [kind: 'with' | 'not', trait: string][] = []
): ParamSchema => ({
  kind: 'query',
  terms: terms.map(([access, trait]) => ({ access, trait })),
  filters: filters.map(([kind, trait]) => ({ kind, trait })),
});

describe('system access check', () => {
  it('accepts shared reads and writes to different traits', () => {
    checkAccess(
      system(
        query([
          ['read', 'Position'],
          ['write', 'Velocity'],
        ]),
        query([['read', 'Position']], [['with', 'Velocity']])
      )
    );
  });

  it('rejects a trait borrowed mutably twice in one query', () => {
    expect(() =>
      checkAccess(
        system(
          query([
            ['write', 'Position'],
            ['read', 'Position'],
          ])
        )
      )
    ).toThrow(/borrows Position mutably twice in parameter 1/);
  });

  it('rejects a write that another query can reach', () => {
    expect(() =>
      checkAccess(system(query([['write', 'Position']]), query([['read', 'Position']])))
    ).toThrow(/borrows Position mutably in parameters 1 and 2/);
  });

  it('accepts overlapping traits when the queries cannot share an entity', () => {
    checkAccess(
      system(
        query([['write', 'Position']], [['with', 'Player']]),
        query([['read', 'Position']], [['not', 'Player']])
      )
    );
  });

  it('rejects a world trait that a query also writes', () => {
    expect(() =>
      checkAccess(
        system(query([['write', 'Time']]), { kind: 'resource', access: 'read', trait: 'Time' })
      )
    ).toThrow(/borrows Time mutably/);
  });
});

describe('scratch block check', () => {
  it('rejects a system that borrows one block twice', () => {
    expect(() =>
      checkAccess(
        system(
          { kind: 'shared', name: 'app::sim::Space' },
          { kind: 'shared', name: 'app::sim::Space' }
        )
      )
    ).toThrow(/takes Space twice/);
  });
});

describe('export name check', () => {
  const trait = (name: string, fields: string[] = []) => ({
    path: `app::sim::${name}`,
    name,
    file: 'sim.rs',
    fields: fields.map((field) => ({ name: field, type: 'f32', len: 0 })),
  });
  const named = (name: string) => ({ path: `app::sim::${name}`, name, file: 'sim.rs', params: [] });

  it('rejects two systems that share a TS name', () => {
    expect(() =>
      checkExports({ traits: [], systems: [named('move_body'), named('moveBody')] })
    ).toThrow(/would both be exported as moveBody/);
  });

  it('rejects a system named after a TS keyword', () => {
    expect(() => checkExports({ traits: [], systems: [named('delete')] })).toThrow(/TS reserves/);
  });

  it('rejects fields that share a TS name', () => {
    expect(() =>
      checkExports({ traits: [trait('Body', ['max_speed', 'maxSpeed'])], systems: [] })
    ).toThrow(/would both be named maxSpeed/);
  });
});

describe('schema growth check', () => {
  const trait = (name: string, fields: string[]) => ({
    path: `app::sim::${name}`,
    name,
    file: 'sim.rs',
    fields: fields.map((field) => ({ name: field, type: 'f32', len: 0 })),
  });
  const moving = { path: 'app::sim::step', name: 'step', file: 'sim.rs', params: [] };
  const before: Schema = { traits: [trait('Position', ['x', 'y'])], systems: [moving] };

  it('accepts a build that adds a trait and a system', () => {
    const after: Schema = {
      traits: [...before.traits, trait('Spin', ['rate'])],
      systems: [...before.systems, { ...moving, path: 'app::sim::spin', name: 'spin' }],
    };
    expect(extendsSchema(before, after)).toBe(true);
  });

  it('refuses a changed layout, changed parameters and a removal', () => {
    expect(extendsSchema(before, { ...before, traits: [trait('Position', ['x', 'y', 'z'])] })).toBe(
      false
    );
    expect(
      extendsSchema(before, { ...before, systems: [{ ...moving, params: [{ kind: 'commands' }] }] })
    ).toBe(false);
    expect(extendsSchema(before, { ...before, systems: [] })).toBe(false);
  });
});
