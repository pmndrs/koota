import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { createWorld, f32, fromStandardSchema, trait } from '../../src';

describe('Standard JSON Schema traits', () => {
  const world = createWorld();

  it('preserves required, defaulted and optional fields when spawning', () => {
    const schema = z.object({
      name: z.string(),
      team: z.enum(['red', 'blue']).default('red'),
      score: z.number().optional(),
    });
    const Player = trait(schema);
    const player = world.spawn(Player({ name: 'Ada' })).get(Player)!;

    expect(player).toStrictEqual({ name: 'Ada', team: 'red', score: undefined });
    expectTypeOf(player.team).toEqualTypeOf<'red' | 'blue'>();
    // @ts-expect-error name is required on add
    expect(() => world.spawn(Player({}))).toThrow('REQUIRED_VALUE');
  });

  it('stores a tuple default in a typed column', () => {
    const schema = z.object({
      label: z.string(),
      position: z.tuple([z.number(), z.number()]).default([0, 1]),
    });
    const fields = fromStandardSchema(schema);
    const Marker = trait({ ...fields, position: f32(fields.position) });
    world.spawn(Marker({ label: 'Home' }));

    const { position } = world.query(Marker).tables()[0].table.columns;
    expectTypeOf(position).toEqualTypeOf<Float32Array<ArrayBuffer>>();
    expect(position.slice(0, 2)).toEqual(new Float32Array([0, 1]));
  });

  it('keeps a factory with validation metadata callable', () => {
    const factory = Object.assign(() => ({ x: 1 }), {
      '~standard': { version: 1 as const, vendor: 'test', validate: () => ({ value: { x: 0 } }) },
    });
    const Position = trait(factory);
    expect(world.spawn(Position).get(Position)).toEqual({ x: 1 });
  });

  it('rejects shapes and defaults that cannot define a trait', () => {
    // @ts-expect-error A trait needs named fields.
    expect(() => trait(z.array(z.number()))).toThrow(/object/);
    // @ts-expect-error A variable-length default cannot define a column.
    expect(() => trait(z.object({ points: z.array(z.number()).default([]) }))).toThrow(/points/);

    const status = z
      .string()
      .toUpperCase()
      .prefault('ready')
      .pipe(z.enum(['READY', 'DONE']));
    expect(() => trait(z.object({ status }))).toThrow(/default.*status/);

    const position = z.tuple([z.number(), z.number().optional()]).default([0, 1]);
    // @ts-expect-error An optional element permits more than one length.
    expect(() => fromStandardSchema(z.object({ position }))).toThrow(/position.*fixed tuple/);

    const offset = z.tuple([z.number(), z.null()]).default([0, null]);
    // @ts-expect-error Tuple defaults cannot contain null.
    expect(() => fromStandardSchema(z.object({ offset }))).toThrow(/offset.*fixed tuple/);
  });
});
