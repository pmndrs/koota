import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  createChanged,
  createWorld,
  f32,
  f64,
  Global,
  Read,
  record,
  relation,
  required,
  trait,
  u8,
  type Entity,
  type Trait,
} from '../../src';

class TestClass {
  public name: string;

  constructor(name = 'TestClass') {
    this.name = name;
  }
}

const Position = trait({ x: 0, y: 0 });

const Test = trait({
  current: 1,
  test: 'hello',
  bool: true,
  arr: () => ['a', 'b', 'c'],
  class: () => new TestClass(),
  bigInt: 1n,
});

const Tag = trait();

type Vec3 = [x: number, y: number, z: number];

describe('Trait', () => {
  const world = createWorld();

  beforeEach(() => {
    world.reset();
  });

  it('should throw an error if the schema contains an object', () => {
    // @ts-expect-error - we want to test the error case
    expect(() => trait({ object: { a: 1, b: 2 } })).toThrow();
  });

  it('should add and remove traits to an entity', () => {
    const entity = world.spawn();

    entity.add(Position);
    entity.add(Test);
    expect(entity.has(Position)).toBe(true);
    expect(entity.has(Test)).toBe(true);

    entity.remove(Position);
    expect(entity.has(Position)).toBe(false);
    expect(entity.has(Test)).toBe(true);

    // Add multiple traits at once.
    entity.add(Position, Test);
    expect(entity.has(Position)).toBe(true);
    expect(entity.has(Test)).toBe(true);

    // Remove multiple traits at once.
    entity.remove(Position, Test);
    expect(entity.has(Position)).toBe(false);
    expect(entity.has(Test)).toBe(false);

    // Can still remove multiple traits when one is missing.
    entity.add(Position, Test);
    entity.remove(Tag, Position, Test);

    expect(entity.has(Position)).toBe(false);
    expect(entity.has(Test)).toBe(false);
    expect(entity.has(Tag)).toBe(false);
  });

  it('rejects setting an absent or removed trait before invoking its callback', () => {
    const sibling = world.spawn(Position({ x: 5 }));
    const entity = world.spawn();
    const update = vi.fn(() => ({ x: 10 }));

    expect(() => entity.set(Position, update)).toThrow(/Add the trait/);
    entity.add(Position);
    entity.set(Position, { x: 1 });
    entity.remove(Position);
    expect(() => entity.set(Position, update)).toThrow(/Add the trait/);

    expect(update).not.toHaveBeenCalled();
    expect(entity.has(Position)).toBe(false);
    expect(sibling.get(Position)).toEqual({ x: 5, y: 0 });
  });

  it('should set defaults based on the schema', () => {
    const entity = world.spawn();

    entity.add(Test);
    const test = entity.get(Test);

    expect(test).toMatchObject({
      current: 1,
      test: 'hello',
      bool: true,
      arr: ['a', 'b', 'c'],
    });
  });

  it('should override defaults with params', () => {
    const entity = world.spawn();

    // Partial
    entity.add(Test({ current: 2, arr: ['d', 'e', 'f'] }));
    let test = entity.get(Test);

    expect(test).toMatchObject({
      current: 2,
      test: 'hello',
      bool: true,
      arr: ['d', 'e', 'f'],
      class: new TestClass(),
    });

    // Reset
    entity.remove(Test);

    // Full
    entity.add(
      Test({
        current: 3,
        test: 'world',
        bool: false,
        arr: ['g', 'h', 'i'],
        class: new TestClass('Me'),
      })
    );

    test = entity.get(Test);
    expect(test).toMatchObject({
      current: 3,
      test: 'world',
      bool: false,
      arr: ['g', 'h', 'i'],
      class: new TestClass('Me'),
    });
  });

  it('should set trait params', () => {
    const entity = world.spawn(Test);
    entity.set(Test, { current: 2, test: 'world' });

    const test = entity.get(Test);
    expect(test).toMatchObject({
      current: 2,
      test: 'world',
      bool: true,
      arr: ['a', 'b', 'c'],
    });
  });

  it('trait props with callbacks should be called on each add', () => {
    const mock = vi.fn(() => new TestClass());
    const Test = trait({ value: mock });

    const entityA = world.spawn(Test);

    expect(mock).toHaveBeenCalledTimes(1);
    expect(entityA.get(Test)!.value).toBeInstanceOf(TestClass);

    const entityB = world.spawn(Test);
    expect(mock).toHaveBeenCalledTimes(2);
    expect(entityB.get(Test)!.value).toBeInstanceOf(TestClass);
  });

  it('only accepts object factories', () => {
    // @ts-expect-error primitive data belongs in a schema field
    trait(() => 'idle');
    // @ts-expect-error primitive data belongs in a schema field
    trait(() => 0);
    expect(trait(() => ({ value: 'idle' }))).toBeDefined();
  });

  it('accepts a null factory for an empty reference', () => {
    class Mesh {}
    const MeshRef = trait(() => null as Mesh | null);
    const world = createWorld();
    const entity = world.spawn(MeshRef);
    expect(entity.get(MeshRef)).toBeNull();

    const mesh = new Mesh();
    entity.set(MeshRef, mesh);
    expect(entity.get(MeshRef)).toBe(mesh);
    const value: Mesh | null = entity.get(MeshRef)!;
    expect(value).toBe(mesh);
  });

  it('requires a value for required fields', () => {
    class Mesh {}
    const MeshRef = trait(required<Mesh>());
    const View = trait({ object: required<Mesh>(), visible: true });
    const mesh = new Mesh();

    const entity = world.spawn(MeshRef(mesh), View({ object: mesh }));
    const ref: Mesh = entity.get(MeshRef)!;
    expect(ref).toBe(mesh);
    expect(entity.get(View)).toEqual({ object: mesh, visible: true });

    const other = world.spawn();
    // @ts-expect-error a required trait cannot be added bare
    expect(() => other.add(MeshRef)).toThrow('REQUIRED_VALUE');
    // @ts-expect-error the required field is missing
    expect(() => other.add(View({ visible: false }))).toThrow('REQUIRED_VALUE');
    expect(other.has(MeshRef) || other.has(View)).toBe(false);
  });

  it('requires input when adding a required AoS trait, also when widened to Trait', () => {
    const Ref = trait(required<{ visible: boolean }>());
    const Widened: Trait = Ref;
    const entity = world.spawn();

    // @ts-expect-error a required AoS trait cannot be added bare
    expect(() => entity.add(Ref)).toThrow('REQUIRED_VALUE');
    // @ts-expect-error a required AoS trait cannot be added bare
    expect(() => world.add(Ref)).toThrow('REQUIRED_VALUE');
    // @ts-expect-error a required AoS trait cannot be added bare
    expect(() => world.spawn(Ref)).toThrow('REQUIRED_VALUE');
    // @ts-expect-error a required AoS trait needs its value
    expect(() => entity.add(Ref())).toThrow('REQUIRED_VALUE');
    // @ts-expect-error an unspecified schema may require input
    expect(() => entity.add(Widened)).toThrow('REQUIRED_VALUE');
    // @ts-expect-error an unspecified schema may require input
    expect(() => world.add(Widened)).toThrow('REQUIRED_VALUE');
    // @ts-expect-error an unspecified schema may require input
    expect(() => world.spawn(Widened)).toThrow('REQUIRED_VALUE');

    const value = { visible: true };
    entity.add(Ref(value));
    world.add(Ref(value));
    expect(entity.get(Ref)).toBe(value);
    expect(world.get(Ref)).toBe(value);
    expect(world.spawn(Ref(value)).get(Ref)).toBe(value);
    expect(world.spawn(Widened(value)).get(Widened)).toBe(value);
  });

  it('can create atomic traits', () => {
    const object = { a: 1, b: 2 };
    const AtomicObject = trait(() => object);
    let entity = world.spawn(AtomicObject);

    // The object is returned by reference.
    expect(object).toBe(entity.get(AtomicObject));
    expect(entity.get(AtomicObject)!.a).toBe(1);

    entity.set(AtomicObject, { a: 2, b: 3 });

    // A new object is set making the reference different.
    expect(object).not.toBe(entity.get(AtomicObject));
    expect(entity.get(AtomicObject)!.a).toBe(2);

    // Can pass in a custom object into the trait.
    entity = world.spawn(AtomicObject({ a: 3, b: 4 }));
    expect(entity.get(AtomicObject)!.a).toBe(3);
    // Works with arrays too.
    const AtomicArray = trait(() => [1, 2, 3]);
    entity = world.spawn(AtomicArray);
    expect(entity.get(AtomicArray)).toEqual([1, 2, 3]);

    entity.set(AtomicArray, [4, 5, 6]);
    expect(entity.get(AtomicArray)).toEqual([4, 5, 6]);
  });

  it('should return undefined for tag traits', () => {
    const IsTag = trait();
    const entity = world.spawn();

    entity.add(IsTag);
    expect(entity.has(IsTag)).toBe(true);

    // Getting a tag trait should not throw
    expect(entity.get(IsTag)).toBeUndefined();
  });

  it.each(['table', 'sparse'] as const)(
    'updates %s records through typed columns in eachRow',
    (storage) => {
      const Sprite = trait({
        position: f32([0, 0]),
        opacity: u8(255),
        speed: 1,
      }).setStorage(storage);
      const sprite = world.spawn(Sprite({ position: [3, 4] }));

      world.query(Sprite).eachRow(({ position, opacity, speed }, row) => {
        expectTypeOf(position).toEqualTypeOf<Float32Array<ArrayBuffer>>();
        expect(position).toBeInstanceOf(Float32Array);
        expect(opacity).toBeInstanceOf(Uint8Array);
        position[row * 2] += speed[row];
        opacity[row] = 128;
      });

      expect(sprite.get(Sprite)).toEqual({ position: [4, 4], opacity: 128, speed: 1 });
    }
  );

  it.each(['table', 'sparse'] as const)('shares only the selected %s columns', (storage) => {
    const Body = trait({
      mass: f64(0),
      speed: f64.shared(0),
      position: f32.shared([1, 2]),
    }).setStorage(storage);
    const body = world.spawn(Body({ speed: 3 }));

    world.query(Body).eachRow(({ mass, speed, position }, row) => {
      expectTypeOf(mass).toEqualTypeOf<Float64Array<ArrayBuffer>>();
      expectTypeOf(speed).toEqualTypeOf<Float64Array<ArrayBufferLike>>();
      expectTypeOf(position).toEqualTypeOf<Float32Array<ArrayBufferLike>>();
      const copy = structuredClone({ mass, speed, position });
      copy.mass[row] = 10;
      copy.speed[row]++;
      copy.position[row * 2] += copy.speed[row];
    });

    expect(body.get(Body)).toEqual({ mass: 0, speed: 4, position: [5, 2] });
  });

  it('keeps a shared column and its values when the table grows', () => {
    const Pixel = trait({ rgba: u8.shared([0, 0, 0, 255]) });
    const first = world.spawn(Pixel({ rgba: [1, 2, 3, 4] }));
    const pixels = world.query(Pixel);
    let capacity = 0;
    pixels.eachTable(({ rgba }) => {
      capacity = rgba.length / 4;
    });
    for (let i = 0; i < capacity; i++) world.spawn(Pixel);

    pixels.eachTable(({ rgba }, { count }) => {
      expect(rgba.buffer).toBeInstanceOf(SharedArrayBuffer);
      expect(rgba[count * 4 - 1]).toBe(255);
    });
    expect(first.get(Pixel)!.rgba).toEqual([1, 2, 3, 4]);
  });

  it.each(['table', 'sparse'] as const)(
    'uses local %s columns when shared memory is unavailable',
    (storage) => {
      vi.stubGlobal('SharedArrayBuffer', undefined);
      try {
        const Body = trait({ speed: f64.shared(0), position: f32.shared([1, 2]) }).setStorage(
          storage
        );
        const body = world.spawn(Body({ speed: 3 }));

        world.query(Body).eachRow(({ speed, position }, row) => {
          expect(speed.buffer).toBeInstanceOf(ArrayBuffer);
          expect(position.buffer).toBeInstanceOf(ArrayBuffer);
          position[row * 2] += speed[row];
        });

        expect(body.get(Body)).toEqual({ speed: 3, position: [4, 2] });
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );

  it('preserves typed fields when sprites spawn and lose a tag', () => {
    const Sprite = trait({ position: f32([1, 2]), opacity: u8(255) });
    const first = world.spawn(Sprite, Tag);
    const moved = world.spawn(Sprite({ position: [3, 4], opacity: 128 }), Tag);

    let added!: Entity;
    world.query(Sprite).each((sprite, entity) => {
      if (entity === first) added = world.spawn(Sprite, Tag);
      sprite.position[0]++;
      sprite.opacity--;
    });

    moved.remove(Tag);
    world.query(Sprite).eachRow(({ position }, row) => {
      position[row * 2 + 1]++;
    });

    expect(first.get(Sprite)).toEqual({ position: [2, 3], opacity: 254 });
    expect(moved.get(Sprite)).toEqual({ position: [4, 5], opacity: 127 });
    expect(added.get(Sprite)).toEqual({ position: [1, 3], opacity: 255 });
  });

  it('reuses a typed schema across traits', () => {
    const xy = { x: f64(0), y: f64(0) };
    const Point = trait(xy);
    const Velocity = trait(xy);
    const body = world.spawn(Point, Velocity({ x: 1, y: 2 }));
    world.query(Point, Velocity).eachRow((p, v, row) => {
      expectTypeOf(p.x).toEqualTypeOf<Float64Array<ArrayBuffer>>();
      expect(v.x).toBeInstanceOf(Float64Array);
      p.x[row] += v.x[row];
      p.y[row] += v.y[row];
    });
    expect(body.get(Point)).toEqual({ x: 1, y: 2 });
  });

  it('tracks changes at the precision of an f32 field', () => {
    const Speed = trait({ value: f32(0.1) });
    world.spawn(Speed);
    const moving = world.spawn(Speed({ value: 1 }));
    const changed = vi.fn();
    world.onChange(Speed, changed);

    world.query(Speed).each((speed) => {
      speed.value = 0.1;
    });

    expect(changed).toHaveBeenCalledExactlyOnceWith(moving);
    expect(moving.get(Speed)!.value).toBe(Math.fround(0.1));
  });

  describe('tuples', () => {
    it('stores tuples by value', () => {
      const scale: Vec3 = [1, 1, 1];
      const Transform = trait({ position: [0, 0, 0], rotation: [0, 0, 0, 1], scale, mass: 1 });
      const a = world.spawn(Transform({ position: [1, 2, 3] }));
      const b = world.spawn(Transform);

      const transform = a.get(Transform)!;
      expectTypeOf(transform.position).toEqualTypeOf<[number, number, number]>();
      expectTypeOf(transform.scale).toEqualTypeOf<Vec3>();
      expectTypeOf(trait({ value: [0, 0] as const }).schema.value).toEqualTypeOf<[number, number]>();
      expect(transform).toEqual({
        position: [1, 2, 3],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
        mass: 1,
      });

      // Neither the snapshot nor the value passed to set aliases storage.
      transform.position[0] = 100;
      const next: Vec3 = [4, 5, 6];
      a.set(Transform, { position: next });
      next[0] = 100;
      expect(a.get(Transform)!.position).toEqual([4, 5, 6]);

      expect(b.get(Transform)!.position).toEqual([0, 0, 0]);
      expect(b.get(Transform)!.scale).not.toBe(scale);
    });

    it('writes tuples mutated in each back and detects changes per component', () => {
      const Position = trait({ value: [0, 0, 0] });
      const Velocity = trait({ value: [0, 0, 0] });
      const Changed = createChanged();
      const changed = vi.fn();
      world.onChange(Position, changed);
      const moving = world.spawn(Position, Velocity({ value: [0, 2, 0] }));
      world.spawn(Position, Velocity);
      expect(world.query(Changed(Position)).length).toBe(2);
      expect(changed).toHaveBeenCalledTimes(2);
      changed.mockClear();

      world.query(Position, Velocity).each((position, velocity) => {
        for (let i = 0; i < 3; i++) position.value[i] += velocity.value[i];
      });

      expect(moving.get(Position)!.value).toEqual([0, 2, 0]);
      expect(changed.mock.calls).toEqual([[moving]]);
      expect([...world.query(Changed(Position))]).toEqual([moving]);
    });

    it('updates touched tuple fields on multi-field traits and tracks changes per field', () => {
      const Transform = trait({
        position: f32([0, 0, 0]),
        rotation: f32([0, 0, 0, 1]),
        mass: f32(1),
      });
      const changed = vi.fn();
      world.onChange(Transform, changed);
      const a = world.spawn(Transform({ position: [1, 2, 3], rotation: [0, 1, 0, 0], mass: 2 }));
      const b = world.spawn(Transform({ position: [4, 5, 6], rotation: [1, 0, 0, 0], mass: 3 }));
      changed.mockClear();

      // Mutating one tuple field leaves the other untouched and notifies only changed rows.
      world.query(Transform).each((transform, entity) => {
        if (entity === a) {
          transform.position[0] += 10;
        } else {
          // Reading without mutating is no change.
          expect(transform.rotation).toEqual([1, 0, 0, 0]);
        }
      });
      expect(a.get(Transform)).toEqual({ position: [11, 2, 3], rotation: [0, 1, 0, 0], mass: 2 });
      expect(b.get(Transform)).toEqual({ position: [4, 5, 6], rotation: [1, 0, 0, 0], mass: 3 });
      expect(changed.mock.calls).toEqual([[a]]);
      changed.mockClear();

      // Assigning a tuple without reading it first writes through and stays readable on the same row.
      world.query(Transform).each((transform, entity) => {
        if (entity === b) {
          transform.position = [7, 8, 9];
          transform.position[1] = 80;
          expect(transform.position).toEqual([7, 80, 9]);
        } else {
          const ref = transform.position;
          transform.position = [11, 2, 3];
          expect(ref).toEqual([11, 2, 3]);
        }
      });
      expect(a.get(Transform)!.position).toEqual([11, 2, 3]);
      expect(b.get(Transform)!.position).toEqual([7, 80, 9]);
      expect(changed.mock.calls).toEqual([[b]]);
    });

    it('keeps untouched tuples clear of entity.set and recovers after a throw in each', () => {
      const Transform = trait({ position: [0, 0, 0], mass: 1 });
      const a = world.spawn(Transform({ position: [1, 2, 3], mass: 1 }));
      const b = world.spawn(Transform({ position: [4, 5, 6], mass: 2 }));

      // Untouched tuple fields do not overwrite direct entity.set writes on the same row.
      world.query(Transform).each((transform, entity) => {
        transform.mass += 1;
        if (entity === a) entity.set(Transform, { position: [9, 8, 7] });
      });
      expect(a.get(Transform)).toEqual({ position: [9, 8, 7], mass: 2 });
      expect(b.get(Transform)).toEqual({ position: [4, 5, 6], mass: 3 });

      // Throwing after mutating a tuple leaves storage unchanged and does not leak into the next walk.
      expect(() => {
        world.query(Transform).each((transform) => {
          transform.position[0] = 999;
          throw new Error('stop');
        });
      }).toThrow('stop');

      const seen: number[][] = [];
      world.query(Read(Transform)).each((transform) => {
        seen.push([...transform.position]);
      });
      expect(seen).toEqual([
        [9, 8, 7],
        [4, 5, 6],
      ]);
    });

    it('supports multi-field tuple traits in Global, sortBy, and sparse walks', () => {
      const Transform = trait({ position: f32([0, 0, 0]), mass: f32(1) });
      const Sparse = trait({ offset: [0, 0], tag: 0 }).setStorage('sparse');
      const changed = vi.fn();
      world.add(Transform({ position: [1, 0, 0], mass: 5 }));
      world.onChange(Transform, changed);

      const entities = [3, 1, 2].map((mass) =>
        world.spawn(
          Transform({ position: [mass, 0, 0], mass }),
          Sparse({ offset: [mass, 0], tag: mass })
        )
      );
      changed.mockClear();

      // Writable Global accumulates tuple updates across rows and notifies once.
      world.query(Sparse, Global(Transform)).each((sparse, global) => {
        global.position[0] += sparse.tag;
        sparse.offset[1] = sparse.tag * 2;
      });
      expect(world.get(Transform)!.position).toEqual([7, 0, 0]);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(entities.map((e) => e.get(Sparse)!.offset)).toEqual([
        [3, 6],
        [1, 2],
        [2, 4],
      ]);

      // sortBy reads scalar and tuple fields on multi-field traits cleanly.
      const byMass = world.query(Transform).sortBy(Transform, (t) => t.mass);
      expect(byMass.toArray()).toEqual([entities[1], entities[2], entities[0]]);
    });

    it('exposes interleaved columns through eachRow', () => {
      const Position = trait({ value: [0, 0, 0], mass: 1 });
      const entities = Array.from({ length: 1500 }, (_, i) =>
        i % 2 === 0 ? world.spawn(Position({ value: [i, i, i] })) : world.spawn()
      ).filter((entity) => entity.has(Position));

      world.query(Position).eachRow((position, row) => {
        expectTypeOf(position).toEqualTypeOf<{ value: number[]; mass: number[] }>();
        position.value[row * 3 + 1] += position.mass[row];
      });

      expect(entities.map((entity) => entity.get(Position)!.value[1])).toEqual(
        entities.map((_, i) => i * 2 + 1)
      );
    });

    it('copies tuples in relation data', () => {
      const Attached = relation({ store: { offset: [0, 0, 0] } });
      const parent = world.spawn();
      const child = world.spawn(Attached(parent));
      const offset: Vec3 = [1, 2, 3];

      expect(child.get(Attached(parent))!.offset).toEqual([0, 0, 0]);

      child.set(Attached(parent), { offset });
      offset[0] = 100;
      child.get(Attached(parent))!.offset[1] = 100;
      expect(child.get(Attached(parent))!.offset).toEqual([1, 2, 3]);
    });

    it('stores tuples that mix numbers with other values and warns about their cost', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const euler: [x: number, y: number, z: number, order?: 'xyz' | 'zyx'] = [0, 0, 0, 'xyz'];
      const Rotation = trait({ value: euler, flags: [true, false] });
      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn.mock.calls[0][0]).toMatch(/value is a tuple that mixes numbers/);
      warn.mockRestore();

      const entity = world.spawn(Rotation({ value: [1, 2, 3, 'zyx'] }));
      const rotation = entity.get(Rotation)!;
      expectTypeOf(rotation.value).toEqualTypeOf(euler);
      expectTypeOf(rotation.flags).toEqualTypeOf<[boolean, boolean]>();
      expect(rotation).toEqual({ value: [1, 2, 3, 'zyx'], flags: [true, false] });
    });

    it('preserves declared element types in tuples with booleans', () => {
      type Value = [value: number, mode: 'local' | 'world', enabled: boolean];
      const value: Value = [0, 'local', true];
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const State = trait({ value });
      warn.mockRestore();

      const entity = world.spawn(State);
      expectTypeOf(entity.get(State)!.value).toEqualTypeOf<Value>();

      entity.set(State, (previous) => {
        expectTypeOf(previous.value).toEqualTypeOf<Value>();
        return { value: [previous.value[0] + 1, 'world', false] satisfies Value };
      });

      expect(entity.get(State)!.value).toEqual([1, 'world', false]);
    });

    it('rejects arrays that are not tuples', () => {
      // @ts-expect-error - a tuple needs a fixed stride
      expect(() => trait({ value: [] })).toThrow(/not a valid tuple/);
      // @ts-expect-error - tuples cannot nest
      expect(() => trait({ value: [[0, 0]] })).toThrow(/not a valid tuple/);
      // @ts-expect-error - tuples cannot hold objects
      expect(() => trait({ value: [0, { order: 'xyz' }] })).toThrow(/not a valid tuple/);
    });
  });

  describe('get with out', () => {
    it('reads into a caller-owned record without allocating', () => {
      const Transform = trait({ position: [0, 0, 0], mass: 1 });
      const entity = world.spawn(Transform({ position: [1, 2, 3] }));
      const out = entity.get(Transform)!;
      const position = out.position;

      entity.set(Transform, { position: [4, 5, 6], mass: 2 });
      expect(entity.get(Transform, out)).toBe(out);
      expect(out).toEqual({ position: [4, 5, 6], mass: 2 });
      expect(out.position).toBe(position);

      // out is a copy, so writing to it leaves storage alone.
      out.position[0] = 100;
      expect(entity.get(Transform)!.position).toEqual([4, 5, 6]);

      // A missing trait leaves out untouched.
      entity.remove(Transform);
      expect(entity.get(Transform, out)).toBeUndefined();
      expect(out.position).toEqual([100, 5, 6]);
      expect(out.mass).toBe(2);

      const Mesh = trait(() => ({ visible: true }));
      // @ts-expect-error - AoS traits return their stored value, so they take no out
      entity.get(Mesh, { visible: false });
    });

    it('creates records of the schema defaults to fill', () => {
      const Transform = trait({ position: [0, 0, 0], mass: 1, tags: () => ['static'] });
      const a = record(Transform);
      const b = record(Transform);

      expect(a).toEqual({ position: [0, 0, 0], mass: 1, tags: ['static'] });
      // Every record owns its tuples and factory values, so filling one leaves the rest alone.
      expect(a.position).not.toBe(b.position);
      expect(a.tags).not.toBe(b.tags);

      const entity = world.spawn(Transform({ position: [1, 2, 3], mass: 2 }));
      expect(entity.get(Transform, a)).toBe(a);
      expect(a).toMatchObject({ position: [1, 2, 3], mass: 2 });
      expect(world.spawn(Transform).get(Transform)!.position).toEqual([0, 0, 0]);

      const Attached = relation({ store: { offset: [0, 0, 0] } });
      const child = world.spawn(Attached(entity, { offset: [4, 5, 6] }));
      const attached = record(Attached);
      expect(child.get(Attached(entity), attached)).toEqual({ offset: [4, 5, 6] });

      const Mesh = trait(() => ({ visible: true }));
      expect(record(Mesh)).toEqual({ visible: true });
      expect(record(Mesh)).not.toBe(record(Mesh));

      // A tag has no data, so like get it has no record.
      expect(record(trait())).toBeUndefined();

      // A required value has no default, so asking for its record is a mistake.
      const MeshRef = trait(required<{ visible: boolean }>());
      const Owns = relation({ store: required<{ visible: boolean }>() });
      // @ts-expect-error - a required trait value has no record
      expect(() => record(MeshRef)).toThrow('[NO_RECORD]');
      // @ts-expect-error - nor does a relation with a required store
      expect(() => record(Owns)).toThrow('[NO_RECORD]');
    });

    it.each([false, true])(
      'reads relation data and world traits into out, exclusive: %s',
      (exclusive) => {
        const Attached = relation({ exclusive, store: { offset: [0, 0, 0], weight: 1 } });
        const parent = world.spawn();
        const child = world.spawn(Attached(parent, { offset: [1, 2, 3] }));
        const offset: Vec3 = [0, 0, 0];
        const attached = { offset, weight: 0 };

        expect(child.get(Attached(parent), attached)).toBe(attached);
        expect(attached).toEqual({ offset: [1, 2, 3], weight: 1 });
        expect(attached.offset).toBe(offset);
        offset[0] = 100;
        expect(child.get(Attached(parent))!.offset).toEqual([1, 2, 3]);

        const missing = world.spawn();
        expect(child.get(Attached(missing))).toBeUndefined();
        expect(child.get(Attached(missing), attached)).toBeUndefined();
        child.remove(Attached(parent));
        expect(child.get(Attached(parent))).toBeUndefined();
        expect(child.get(Attached(parent), attached)).toBeUndefined();
        expect(attached).toEqual({ offset: [100, 2, 3], weight: 1 });

        const Time = trait({ delta: 0 });
        world.add(Time({ delta: 0.016 }));
        const time = { delta: 0 };
        expect(world.get(Time, time)).toBe(time);
        expect(time.delta).toBe(0.016);
      }
    );
  });
});
