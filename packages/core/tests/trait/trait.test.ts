import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  createChanged,
  createWorld,
  f32,
  i32,
  f64,
  Read,
  record,
  relation,
  required,
  Self,
  setColumnStagger,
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

  it('accepts factories for fields of an explicit record type', () => {
    type ItemRecord = { count: number; label: string; pair: [number, string] };
    const Item = trait<ItemRecord>({ count: 0, label: '', pair: () => [0, ''] });
    const first = world.spawn(Item);
    const second = world.spawn(Item);
    expectTypeOf(first.get(Item)).toEqualTypeOf<ItemRecord | undefined>();
    expect(first.get(Item)!.pair).not.toBe(second.get(Item)!.pair);
    world.query(Item).each((item) => {
      expectTypeOf(item.pair).toEqualTypeOf<[number, string]>();
      expect(item.pair).toEqual([0, '']);
    });

    // @ts-expect-error The factory must return the declared pair.
    trait<ItemRecord>({ count: 0, label: '', pair: () => [0, 0] });
  });

  it('accepts a tuple literal alongside a nullable array in an explicit record', () => {
    type AttackState = { stages: { damage: number }[] | null; range: [number, number] };
    const Attack = trait<AttackState>({ stages: null, range: [0, 0] });
    const entity = world.spawn(Attack);
    expectTypeOf(entity.get(Attack)).toEqualTypeOf<AttackState | undefined>();
    expect(entity.get(Attack)).toEqual({ stages: null, range: [0, 0] });
    entity.set(Attack, { stages: [{ damage: 10 }] });
    world.query(Attack).each((attack) => {
      attack.range.$1 = 10;
    });
    expect(entity.get(Attack)).toEqual({ stages: [{ damage: 10 }], range: [0, 10] });
  });

  it('keeps an explicit factory schema distinct from a packed tuple', () => {
    const ArrayField = trait<{ pair: () => [number, number] }>({ pair: () => [0, 1] });
    const Packed = trait<{ pair: [number, number] }>({ pair: [0, 1] });
    world.spawn(ArrayField, Packed);
    world.query(ArrayField, Packed).each((array, packed) => {
      expect(array.pair[1]).toBe(1);
      expect(packed.pair.$1).toBe(1);
    });
  });

  it('requires one non-null tuple size in an explicit record', () => {
    type Range = [number, number];
    // @ts-expect-error A null default has no tuple storage for the cursor to read.
    trait<{ range: Range; offset: Range | null }>({ range: [0, 0], offset: null });
    // @ts-expect-error A packed tuple cannot later be set to null.
    trait<{ range: Range | null }>({ range: [0, 0] });
    // @ts-expect-error An array type leaves the stride open.
    trait<{ range: number[] }>({ range: [0, 0] });
    // @ts-expect-error A nullable array of numbers has no fixed stride either.
    trait<{ range: number[] | null }>({ range: null });
    // @ts-expect-error Both alternatives must have the same stride.
    trait<{ range: Range | Vec3 }>({ range: [0, 0] });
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

  it.each(['table', 'sparse'] as const)('updates %s records through typed fields', (storage) => {
    const Sprite = trait({
      position: f32([0, 0]),
      opacity: u8(255),
      speed: 1,
    }).setStorage(storage);
    const sprite = world.spawn(Sprite({ position: [3, 4] }));

    world.query(Sprite).each((sprite) => {
      expect(sprite.position.array).toBeInstanceOf(Float32Array);
      sprite.position.$0 += sprite.speed;
      sprite.opacity = 128;
    });

    expect(sprite.get(Sprite)).toEqual({ position: [4, 4], opacity: 128, speed: 1 });
  });

  it('shares only the selected columns', () => {
    const Body = trait({
      mass: f64(0),
      speed: f64.shared(0),
      position: f32.shared([1, 2]),
    });
    const body = world.spawn(Body({ speed: 3 }));

    const { mass, speed, position } = world.query(Body).tables()[0].table.columns;
    expectTypeOf(mass).toEqualTypeOf<Float64Array<ArrayBuffer>>();
    expectTypeOf(speed).toEqualTypeOf<Float64Array<ArrayBufferLike>>();
    expectTypeOf(position).toEqualTypeOf<Float32Array<ArrayBufferLike>>();
    const copy = structuredClone({ mass, speed, position });
    copy.mass[0] = 10;
    copy.speed[0]++;
    copy.position[0] += copy.speed[0];

    expect(body.get(Body)).toEqual({ mass: 0, speed: 4, position: [5, 2] });
  });

  it('keeps a shared column and its values when the table grows', () => {
    const Pixel = trait({ rgba: u8.shared([0, 0, 0, 255]) });
    const first = world.spawn(Pixel({ rgba: [1, 2, 3, 4] }));
    const pixels = world.query(Pixel);
    const capacity = world.defer(() => pixels.tables()[0].table.columns.rgba.length / 4);
    for (let i = 0; i < capacity; i++) world.spawn(Pixel);

    world.defer(() => {
      for (const { table } of pixels.tables()) {
        const { rgba } = table.columns;
        const count = table.count;
        expect(rgba.buffer).toBeInstanceOf(SharedArrayBuffer);
        expect(rgba[count * 4 - 1]).toBe(255);
      }
    });
    expect(first.get(Pixel)!.rgba).toEqual([1, 2, 3, 4]);
  });

  it('starts large columns at their buffers when the column stagger is off', () => {
    setColumnStagger(false);
    try {
      const Body = trait({ mass: f64(0), speed: f64(0) });
      for (let i = 0; i < 4096; i++) world.spawn(Body({ mass: i, speed: -i }));

      const { mass, speed } = world.query(Body).tables()[0].table.columns;
      expect(new Float64Array(mass.buffer)[4095]).toBe(4095);
      expect(new Float64Array(speed.buffer)[4095]).toBe(-4095);

      const Cells = trait([{ mass: f64(0), speed: f64(0) }]);
      const cells = world.spawn(Cells).get(Cells)!;
      cells.resize(4096);
      cells.columns.speed[4095] = 3;
      expect(new Float64Array(cells.columns.speed.buffer)[4095]).toBe(3);
    } finally {
      setColumnStagger(true);
    }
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

        world.query(Body).each(({ speed, position }) => {
          expect(position.array.buffer).toBeInstanceOf(ArrayBuffer);
          position.$0 += speed;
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
    world.query(Sprite, Self).each((sprite, entity) => {
      if (entity === first) added = world.spawn(Sprite, Tag);
      sprite.position.$0++;
      sprite.opacity--;
    });

    moved.remove(Tag);
    for (const { table } of world.query(Sprite).tables()) {
      const { position } = table.columns;
      const count = table.count;
      for (let row = 0; row < count; row++) position[row * 2 + 1]++;
    }

    expect(first.get(Sprite)).toEqual({ position: [2, 3], opacity: 254 });
    expect(moved.get(Sprite)).toEqual({ position: [4, 5], opacity: 127 });
    expect(added.get(Sprite)).toEqual({ position: [1, 3], opacity: 255 });
  });

  it('reuses a typed schema across traits', () => {
    const xy = { x: f64(0), y: f64(0) };
    const Point = trait(xy);
    const Velocity = trait(xy);
    const body = world.spawn(Point, Velocity({ x: 1, y: 2 }));
    const [p, v] = world.query(Point, Velocity).tables()[0].table.columns;
    expectTypeOf(p.x).toEqualTypeOf<Float64Array<ArrayBuffer>>();
    expect(v.x).toBeInstanceOf(Float64Array);
    p.x[0] += v.x[0];
    p.y[0] += v.y[0];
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

    it('hands out a tuple cursor for a tuple field in each', () => {
      const Body = trait({ position: f32([0, 0, 0]), rotation: [0, 0, 0, 1] });
      const Push = trait({ force: [0, 0, 0] });
      world.spawn(Body, Push);
      const body = world.spawn(Body({ position: [1, 2, 3] }), Push({ force: [10, 20, 30] }));
      const out: Vec3 = [0, 0, 0];

      world.query(Body, Read(Push), Self).each(({ position, rotation }, { force }, entity) => {
        if (entity !== body) return;
        expectTypeOf(position.$0).toEqualTypeOf<number>();
        expectTypeOf(position.read()).toEqualTypeOf<[number, number, number]>();

        // An element by a property named for its index, or with the index as a value.
        position.$0 += force.$0;
        position.set(1, position.at(1) + force.at(1));
        // The whole tuple, copied out and stored.
        expect(position.read(out)).toBe(out);
        expect(out).toEqual([11, 22, 3]);
        rotation.write([0, 1, 0, 0]);
        // Where the tuple is stored.
        expect(position.array[position.offset + 2]).toBe(3);

        // @ts-expect-error A tuple cursor is not an array.
        expect(() => position[0]).toThrow('[TUPLE_CURSOR]');
        // @ts-expect-error The tuple cursor of a read term has no setters.
        expect(() => (force.$0 = 1)).toThrow(TypeError);
      });

      expect(body.get(Body)).toEqual({ position: [11, 22, 3], rotation: [0, 1, 0, 0] });
    });

    it('takes a numeric tuple of any length and names the elements of a short one', () => {
      const SLOTS = 64;
      const Links = trait({
        near: i32(Array(2 * SLOTS - 1).fill(-1)),
        weight: f32.shared(Array<number>(SLOTS).fill(0)),
        matrix: f32([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
        wide: f32([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7]),
      });
      const changed = vi.fn();
      world.onChange(Links, changed);
      const plain = world.spawn(Links);
      const given = world.spawn(Links({ near: Array(127).fill(5) }));
      changed.mockClear();

      // A length the type does not know makes the field an array of numbers.
      expectTypeOf(plain.get(Links)!.near).toEqualTypeOf<number[]>();
      expect(plain.get(Links)!.near).toEqual(Array(127).fill(-1));
      expect(plain.get(Links)!.weight).toEqual(Array(64).fill(0));
      expect(given.get(Links)!.near).toEqual(Array(127).fill(5));

      world.query(Links, Self).each(({ near, weight, matrix, wide }, entity) => {
        if (entity !== plain) return;
        expectTypeOf(near.at(3)).toEqualTypeOf<number>();
        expectTypeOf(near.read()).toEqualTypeOf<number[]>();
        // A long tuple is reached by an index as a value.
        for (let i = 0; i < 127; i++) near.set(i, near.at(i) + i);
        weight.write(Array(64).fill(0.5));
        expect(near.array[near.offset + 126]).toBe(125);
        expect(near.read().length).toBe(127);
        expect(() => near.at(127)).toThrow('[TUPLE_INDEX]');
        expect(() => near.write([1, 2])).toThrow('[TUPLE_LENGTH]');
        // @ts-expect-error A tuple cursor is not an array.
        expect(() => near[0]).toThrow('[TUPLE_CURSOR]');

        // Up to sixteen elements have a name each. A longer tuple has none.
        matrix.$15 += 1;
        // @ts-expect-error A tuple of a length the type does not know names no element.
        expect(near.$0).toBeUndefined();
        // @ts-expect-error Nor does a tuple of more than sixteen.
        expect(wide.$16).toBeUndefined();
        expect(wide.at(16)).toBe(7);
      });

      expect(plain.get(Links)!.near[126]).toBe(125);
      expect(plain.get(Links)!.weight).toEqual(Array(64).fill(0.5));
      expect(plain.get(Links)!.matrix[15]).toBe(2);
      expect(changed.mock.calls).toEqual([[plain]]);
      // One typed column holds every entity's tuple.
      for (const { table } of world.query(Links).tables()) {
        const links = table.columns;
        const count = table.count;
        expect(links.near).toBeInstanceOf(Int32Array);
        expect(links.near.length).toBeGreaterThanOrEqual(count * 127);
      }
      expect(() => i32([])).toThrow(TypeError);
      // The type cannot hold a value to a length it does not know, so development builds do.
      expect(() => world.spawn(Links({ near: [1, 2] }))).toThrow('[TUPLE_LENGTH]');
      expect(() => plain.set(Links, { near: Array(128).fill(0) })).toThrow('[TUPLE_LENGTH]');
      expect(plain.get(Links)!.near[126]).toBe(125);
    });

    it('writes tuple elements in each and detects changes per element', () => {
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
        for (let i = 0; i < 3; i++) {
          position.value.set(i, position.value.at(i) + velocity.value.at(i));
        }
      });

      expect(moving.get(Position)!.value).toEqual([0, 2, 0]);
      expect(changed.mock.calls).toEqual([[moving]]);
      expect([...world.query(Changed(Position))]).toEqual([moving]);
    });

    it('exposes interleaved columns through tables', () => {
      const Position = trait({ value: [0, 0, 0], mass: 1 });
      const entities = Array.from({ length: 1500 }, (_, i) =>
        i % 2 === 0 ? world.spawn(Position({ value: [i, i, i] })) : world.spawn()
      ).filter((entity) => entity.has(Position));

      for (const { table } of world.query(Position).tables()) {
        const position = table.columns;
        const count = table.count;
        expectTypeOf(position).toEqualTypeOf<{ readonly value: number[]; readonly mass: number[] }>();
        for (let row = 0; row < count; row++) position.value[row * 3 + 1] += position.mass[row];
      }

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
      const euler: [x: number, y: number, z: number, order: 'xyz' | 'zyx'] = [0, 0, 0, 'xyz'];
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

    it('requires the declared tuple length for defaults and writes', () => {
      const values: number[] = [0, 0];
      const open: [number, ...number[]] = [0, 0];
      // @ts-expect-error A variable-length array needs a factory.
      trait({ values });
      // @ts-expect-error A rest element leaves the stride open.
      trait({ value: open });
      // A numeric column is always a tuple, so it takes an array of any length.
      f32(open);
      // @ts-expect-error A relation also copies one fixed tuple per pair.
      relation({ store: { offset: open } });

      const Path = trait({ start: [0, 0], points: () => values.slice() });
      const entity = world.spawn(Path);
      world.query(Path).each(({ start, points }) => {
        points.push(3);
        // @ts-expect-error A tuple write must match the declared size.
        start.write(values);
        start.write([1, 2]);
      });
      expect(entity.get(Path)).toEqual({ start: [1, 2], points: [0, 0, 3] });
    });

    it('rejects arrays that are not tuples', () => {
      // @ts-expect-error A tuple cannot contain null.
      expect(() => trait({ value: [0, null] })).toThrow(/not a valid tuple/);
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
