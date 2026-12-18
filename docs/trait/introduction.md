---
title: Trait
description: Trait API
nav: 3
---

Traits are self-contained slices of data you attach to an entity to define its state. They serve the same purpose as components in a traditional ECS. We call them traits to avoid confusion with React or web components.

## Basic usage

A trait can be created with a schema that describes the kind of data it will hold.

```js
const Position = trait({ x: 0, y: 0, z: 0 })
```

A schema supports primitive values and [tuples](#tuples) with **no** nested objects or other arrays. In cases where the data needs to initialized for each instance of the trait, or complex structures are required, a callback initializer can be used.

> [!TIP]
> Take note of the difference between schema-based and
> callback-based traits as shown below

```js
// ❌ Objects, and arrays that are not tuples, are not allowed in trait schemas
const Inventory = trait({
  items: [],
  vec3: { x: 0, y: 0, z: 0 },
  max: 10,
})

// ✅ Use a callback initializer for arrays and objects
const Inventory = trait({
  items: () => [],
  vec3: () => ({ x: 0, y: 0, z: 0 }),
  max: 10,
})
```

> [!NOTE]
> It looks obvious to support nested stores, but doing so makes algorithms that work with the data exponentially more complex. If all data can be assumed scalar then any operation is guaranteed to be the simplest and fastest algorithm possible. This is called the First Normal Form in relational database theory. [You can read more here](https://www.dataorienteddesign.com/dodbook/node3.html#SECTION00340000000000000000).

Sometimes a trait only has one field that points to an object instance. In cases like this, it is useful to skip the schema and use a callback directly in the trait.

```js
const Velocity = trait(() => new THREE.Vector3())

// The returned state is simply the instance
const velocity = entity.get(Velocity)
```

A trait with no schema at all is a tag. It holds no data and marks an entity as being something.

```js
const IsPlayer = trait()

const player = world.spawn(IsPlayer)
player.has(IsPlayer) // true
```

Schema-based and callback-based traits are used similarly, but their data is stored differently. See [how traits are stored](#how-traits-are-stored).

## Required fields

Some values have no sensible default, such as a DOM element or a Three object that only exists once the view mounts. Declare these with `required` and give the value when the trait is added. The type argument is the type of the value, and reads return it without `null`.

```ts
import { required, trait } from 'koota'

// A whole trait value
const Ref = trait(required<HTMLDivElement>())

// A single field next to fields with defaults
const View = trait({ object: required<THREE.Object3D>(), visible: true })

entity.add(Ref(div))
entity.add(View({ object: mesh }))

const view = entity.get(View) // { object: THREE.Object3D, visible: boolean }
```

Adding the trait without its required values is a type error. With [assertions](../advanced/asserts.md) enabled it also throws, and without them the value is left `undefined`.

```ts
// ❌ Both are type errors
entity.add(Ref)
entity.add(View({ visible: false }))
```

> [!NOTE]
> [`record(Trait)`](#trait-record) builds a record from the schema defaults, and a required value has none. `record(View)` leaves the required value `undefined` for `get` to fill. `Ref` is nothing but its required value, so `record(Ref)` is a type error and throws.

## Standard JSON Schema

You can reuse an object schema from a library that supports [Standard JSON Schema](https://standardschema.dev/json-schema), such as Zod 4.2+. Koota reads the schema once. Validate external data separately before writing it to the world.

```ts
import { f32, fromStandardSchema, trait } from 'koota'
import { z } from 'zod'

const MarkerSchema = z.object({
  label: z.string(), // Required on add
  position: z.tuple([z.number(), z.number()]).default([0, 0]),
  priority: z.number().optional(), // Starts as undefined
})

const Marker = trait(MarkerSchema)

const fields = fromStandardSchema(MarkerSchema) // Spread the fields to choose typed columns
const MapMarker = trait({ ...fields, position: f32(fields.position) }) // Float32Array for GPU uploads

const home = world.spawn(MapMarker({ label: 'Home' }))
home.get(MapMarker) // { label: 'Home', position: [0, 0], priority: undefined }
```

The library must expose both input and output descriptions for JSON Schema Draft 2020-12. The input determines which fields a caller must supply. The output describes the stored values.

- Required inputs become [required fields](#required-fields). Give the value on add, even when a schema annotation suggests a default. A required array is stored by reference. Give a tuple a default to store its elements in a column.
- Koota reads defaults only from the output schema. A field that is optional on input and required on output needs an explicit output default. Input defaults may still need a transformation, as with Zod prefaults. Some libraries, including ArkType, can report defaults only on input.
- Defaults can be primitives or nonempty tuples of primitives. The output schema must fix both the minimum and maximum tuple length. With Valibot, use a strict tuple to supply both bounds.
- Use field names that are valid JavaScript identifiers and do not shadow `Object.prototype`. For nested object defaults or variable-length arrays, define the field with a factory in an ordinary trait.

## Tuples

A tuple is a fixed-size field such as a vector, quaternion, matrix or Euler. Its default sets its length, and the field is stored by value like any other primitive.

```js
import { mat4, quat, vec3 } from 'math'

const Transform = trait({
  position: vec3.create(),
  rotation: quat.create(),
  scale: vec3.fromValues(1, 1, 1),
  matrix: mat4.create(),
})

entity.set(Transform, { position: [1, 2, 3] })

// Tuples are copied in and out, so this array never aliases the store
const { position } = entity.get(Transform)
```

In `each` and a view's `get`, a tuple field is a **tuple cursor**. It reads and writes the stored elements in place and is not an array, so array math such as [pmndrs/math](https://github.com/pmndrs/math) works on a copy.

```js
const p = vec3.create()
const m = mat4.create()

world.query(Transform, Velocity).each(({ position, matrix }, velocity) => {
  // Each element is a property named by its index
  position.$0 += velocity.value.$0 * delta

  // at and set take the index as a value
  for (let i = 1; i < 3; i++) {
    position.set(i, position.at(i) + velocity.value.at(i) * delta)
  }

  // Math libraries take arrays, so read copies the tuple out and write stores one
  matrix.write(mat4.fromTranslation(m, position.read(p)))
})
```

> [!NOTE]
>
> - `read()` without an argument returns a new array. In a walk, pass one you keep.
> - `position[0]` does not work on a tuple cursor. Development builds throw.
> - `array` and `offset` say where the tuple is stored, as `array[offset + i]`. A write through `array` is not detected as a change.

A tuple holds at least one value and only primitives. Use a callback initializer for anything else, such as a list that grows.

> [!NOTE]
> A tuple can mix numbers with other values, such as an Euler with its rotation order, `[0, 0, 0, 'xyz']`. Every number written to a mixed tuple allocates, which is fine for data read and set through entities but slow in tight loops. Development builds [warn](../advanced/asserts.md#warnings) about it. To keep it fast, move the other values to their own field, like `{ rotation: [0, 0, 0], order: 'xyz' }`.

## How traits are stored

Schema-based traits use Structure of Arrays (SoA) storage and callback-based traits use Array of Structures (AoS) storage. [Learn more about AoS and SoA here](https://en.wikipedia.org/wiki/AoS_and_SoA).

### Structure of Arrays

When using a schema, each property is stored in its own array. This can lead to better cache locality when accessing a single property across many entities. This is always the fastest option for data that has intensive operations.

```js
const Position = trait({ x: 0, y: 0, z: 0 });

// Internally, this creates a store structure like:
const store = {
  x: [0, 0, 0, ...], // Array for x values
  y: [0, 0, 0, ...], // Array for y values
  z: [0, 0, 0, ...], // Array for z values
};
```

A tuple field is one array with each entity's components side by side.

```js
const Body = trait({ velocity: [0, 0, 0], mass: 1 });

// Internally, this creates a store structure like:
const store = {
  velocity: [x0, y0, z0, x1, y1, z1, ...], // Three values per entity
  mass: [1, 1, ...],
};
```

### Typed numeric columns

Wrap a number or tuple in a numeric descriptor to choose its column type. For example, `trait({ x: f64(0), y: f64(0) })` stores each coordinate in a `Float64Array`. [`tables()`](../query/introduction.md#whole-tables) hands out the arrays of table traits directly. For a sparse trait, a tuple cursor's `array` and `offset` in `each` give the array and where the entity's tuple starts. Records still hold ordinary numbers and tuples.

Use `.shared()` on any numeric descriptor, such as `f64.shared(0)` or `f32.shared([0, 0])`. Koota uses a `SharedArrayBuffer` when available and falls back to a local `ArrayBuffer`. Check for shared memory before starting workers. Synchronize access and finish using the column before a structural change, which can replace it.

> [!NOTE]
> A large typed column starts a few cache lines into its buffer. Columns of one size otherwise sit a power of two apart in memory, where a walk that reads and writes several of them runs several times slower. The effect is known as [4K aliasing](https://github.com/Kobzol/hardware-effects/blob/master/4k-aliasing/README.md). Pass the array itself to a worker or an upload, not its `buffer`. To start every column at its buffer instead, call `setColumnStagger(false)` before spawning.

> [!NOTE]
> Scalar descriptors reserve consecutive numbers just below `-(2 ** -970)` in schema defaults. To use a plain default in that range, wrap it in a function, as in `trait({ x: () => value })`. Values passed to `spawn` or `set` have no such restriction.

### Array of Structures

When using a callback, each entity's trait data is stored as a single value in an array. This is useful for compatibility with third party libraries like Three and class instances. Put primitive data in a schema field. For unique lookup keys, define an [identifier](../advanced/identifiers.md).

```js
const Velocity = trait(() => ({ x: 0, y: 0, z: 0 }))

// Internally, this creates a store structure like:
const store = [
  { x: 0, y: 0, z: 0 },
  { x: 0, y: 0, z: 0 },
  { x: 0, y: 0, z: 0 },
  // ...
]

// Similarly, this will create a new instance of Mesh in each index
const Mesh = trait(() => new THREE.Mesh())
```

## Storage

A trait's storage decides where its records live. Koota chooses between two strategies.

- **Table.** Entities with the same table traits share a table and sit in adjacent rows, which makes walks fast. Adding or removing the trait moves the entity's row to another table. Every plain trait starts here.
- **Sparse.** Records are kept by entity id. Adding or removing the trait moves nothing, and a walk looks up each entity.

Koota moves a trait to sparse storage when tables cost more than they save. That is when entities gain and lose it often, or when a tag held in many combinations splits entities into many small tables. The move happens as part of a spawn, add, removal or destroy that moves a row, never during a walk or another read. It keeps every value and runs no hook. A moved trait moves back when the walks that read it come to cost more than the move saves. A trait that has gone both ways needs more evidence to move again.

### Specifying storage

`setStorage` prevents automatic moves. It throws if a world has already used the trait or if the trait is a machine state (always sparse).

```js
// A tag that toggles every few frames
const IsHovered = trait().setStorage('sparse')

// Keep positions in tables
const Position = trait({ x: 0, y: 0 }).setStorage('table')

IsHovered.storage // 'sparse'
```

`tables()` needs all row traits in tables, including filters. It throws if you set any to sparse.

Koota restores table storage as needed and keeps it until the world resets or is destroyed. The move needs a moment when no walk or hook holds rows. A call that arrives while one does throws, and the trait returns once they end.

## Field references

A schema trait exposes a stable reference to each declared field. The reference still selects entities by their trait, including when the field is zero or false. A tag or factory trait has no selectable fields.

```ts
const Health = trait({ hp: 100, max: 100 })
const Time = trait({ delta: 0, elapsed: 0 })
const { hp } = Health.field
const unit = world.spawn(Health)
world.add(Time)

unit.get(hp) // 100
world.get(unit, hp) // 100
world.get(Time.field.delta) // 0

const units = world.query(Health)
units.select(hp).get(unit) // 100
units.select(hp, Global(Time.field.delta)).each((value, dt) => draw(value, dt))
const LowHealth = Where(hp, (value) => value < 20)
```

`entity.get` and `world.get` return `undefined` when the trait is absent. A view's `get` requires a matching entity that holds the selected traits. A field in `tables()` returns its column. Scalar fields pass their value to `each` and view lookups. For a tuple, entity and world reads return a snapshot, while a view lends a read-only tuple cursor. Pass an array you own as the last argument, as in `unit.get(position, out)`, and the tuple is copied into it without allocating.

Fields are read-only. Write to `Health` to change HP. A write to any field of `Health` can recheck `LowHealth`. A field passed to `Global` reads the world value once per walk. Field names such as `Player.field.name` and `Line.field.length` work like any other key.

## Trait record

The state of a given entity-trait pair is called a trait record and is like the row of a table in a database. When the trait store is SoA the record returned is a snapshot of the state. For AoS, it is the stored value, which can be an object reference or a primitive. A tag has no data, so it has no record and `get` returns `undefined`. Check for it with `has`.

```js
// SoA store
const Position = trait({ x: 0, y: 0, z: 0 })
entity.add(Position)
// Returns a snapshot of the arrays
const position = entity.get(Position)
// position !== position2
const position2 = entity.get(Position)

// AoS store
const Velocity = trait(() => ({ x: 0, y: 0, z: 0 }))
entity.add(Velocity)
// Returns a ref to the object inserted
const velocity = entity.get(Velocity)
// velocity === velocity2
const velocity2 = entity.get(Velocity)
```

To read a SoA trait without allocating, pass a record you own. Koota fills it in place and returns it. `record(Trait)` creates one from the schema defaults with its own copy of every tuple, so make it once and reuse it. It takes a relation too, shaped by its store. AoS traits return their stored value, so they take no record.

```js
const transform = record(Transform) // allocates once

for (const entity of world.query(Transform)) {
  entity.get(Transform, transform) // refills it in place
  vec3.add(transform.position, transform.position, offset)
  entity.set(Transform, transform) // copies back without allocating
}
```

A record from an earlier `get` works too.

Use `TraitRecord` to type this state.

```ts
type PositionRecord = TraitRecord<typeof Position>
```

## Typing traits

Traits can have a schema type passed into its generic. This can be useful if the inferred type is not good enough.

```ts
type AttackerSchema = {
  continueCombo: boolean | null
  currentStageIndex: number | null
  stages: Array<AttackStage> | null
  startedAt: number | null
}

const Attacker = trait<AttackerSchema>({
  continueCombo: null,
  currentStageIndex: null,
  stages: null,
  startedAt: null,
})
```

However, this will not work with interfaces without a workaround due to intended behavior in TypeScript: https://github.com/microsoft/TypeScript/issues/15300
Interfaces can be used with `Pick` to convert the key signatures into something our type code can understand.

```ts
interface AttackerSchema {
  continueCombo: boolean | null
  currentStageIndex: number | null
  stages: Array<AttackStage> | null
  startedAt: number | null
}

// Pick is required to not get type errors
const Attacker = trait<Pick<AttackerSchema, keyof AttackerSchema>>({
  continueCombo: null,
  currentStageIndex: null,
  stages: null,
  startedAt: null,
})
```
