import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { createWorld, f32, fromStandardSchema, trait } from '../../src';

describe('fromStandardSchema', () => {
  const world = createWorld();

  it('preserves required, defaulted and optional fields when spawning', () => {
    const schema = z.object({
      name: z.string(),
      team: z.enum(['red', 'blue']).default('red'),
      score: z.number().optional(),
    });
    const Player = trait(fromStandardSchema(schema));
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

    const [{ position }] = world.query(Marker).tables()[0];
    expectTypeOf(position).toEqualTypeOf<Float32Array<ArrayBuffer>>();
    expect(position.slice(0, 2)).toEqual(new Float32Array([0, 1]));
  });

  it('rejects defaults that cannot define the stored value', () => {
    const status = z
      .string()
      .toUpperCase()
      .prefault('ready')
      .pipe(z.enum(['READY', 'DONE']));
    expect(() => fromStandardSchema(z.object({ status }))).toThrow(/default.*status/);

    const position = z.tuple([z.number(), z.number().optional()]).default([0, 1]);
    expect(() => fromStandardSchema(z.object({ position }))).toThrow(/position.*fixed tuple/);
  });
});
