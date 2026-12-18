import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { createWorld, f32, fromStandardSchema, trait, u8 } from '../../src';

describe('fromStandardSchema', () => {
  const world = createWorld();

  it('turns defaults into fields that can be used directly or wrapped for uploads', () => {
    const fields = fromStandardSchema(
      z.object({
        position: z.tuple([z.number(), z.number()]).default([0, 1]),
        opacity: z.number().default(255),
        label: z.string().default(''),
      })
    );
    const Plain = trait(fields);
    const Particle = trait({
      ...fields,
      position: f32(fields.position),
      opacity: u8(fields.opacity),
    });
    const plain = world.spawn(Plain).get(Plain);
    expect(plain).toEqual({ position: [0, 1], opacity: 255, label: '' });
    expect(world.spawn(Particle).get(Particle)).toEqual(plain);

    world.spawn(Particle({ position: [2, 3], opacity: 0 }));
    const [{ position, opacity, label }, { count }] = world.query(Particle).tables()[0];
    expectTypeOf(position).toEqualTypeOf<Float32Array<ArrayBuffer>>();
    expectTypeOf(opacity).toEqualTypeOf<Uint8Array<ArrayBuffer>>();
    expectTypeOf(label).toEqualTypeOf<string[]>();
    expect(position.slice(0, count * 2)).toEqual(new Float32Array([0, 1, 2, 3]));
    expect(opacity.slice(0, count)).toEqual(new Uint8Array([255, 0]));
  });

  it('uses input defaults only when they can be stored as output values', () => {
    const fields = fromStandardSchema(
      z.object({ x: z.number().prefault(0), y: z.number().nullable().default(null) })
    );
    expect(fields).toEqual({ x: 0, y: null });

    const converted = z.object({ x: z.string().default('0').pipe(z.coerce.number()) });
    expect(() => fromStandardSchema(converted)).toThrow(/default.*"x"/);
  });

  it('requires only input fields without defaults and keeps optional fields writable', () => {
    const Player = trait(
      fromStandardSchema(
        z.object({
          name: z.string(),
          team: z.enum(['red', 'blue']).default('red'),
          active: z.boolean().default(false),
          score: z.number().optional(),
        })
      )
    );
    const entity = world.spawn(Player({ name: 'Ada' }));
    const player = entity.get(Player)!;
    expectTypeOf(player).toEqualTypeOf<{
      name: string;
      team: 'red' | 'blue';
      active: boolean;
      score: number | undefined;
    }>();
    expect(player).toStrictEqual({ name: 'Ada', team: 'red', active: false, score: undefined });
    entity.set(Player, { score: 42 });
    expect(entity.get(Player)?.score).toBe(42);
    // @ts-expect-error name is required on add
    expect(() => world.spawn(Player({ team: 'blue' }))).toThrow('REQUIRED_VALUE');
    // @ts-expect-error team is inferred from the schema
    Player({ name: 'Ada', team: 'green' });
  });

  it('rejects schemas that cannot supply a trait layout', () => {
    expect(() => fromStandardSchema(z.array(z.string()))).toThrow(/object/);
    expect(() => fromStandardSchema(z.object({ values: z.array(z.number()).default([1]) }))).toThrow(
      /values/
    );
    expect(() =>
      fromStandardSchema(z.object({ point: z.object({ x: z.number() }).default({ x: 0 }) }))
    ).toThrow(/point/);
    expect(() => fromStandardSchema(z.object({ 'not-a-field': z.number() }))).toThrow(/not-a-field/);
  });
});
