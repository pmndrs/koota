---
title: Trait
description: Trait API
nav: 4
---

Traits are self-contained slices of data you attach to an entity to define its state. They serve the same purpose as components in a traditional ECS. We call them traits to avoid confusion with React or web components.

- [Basic Usage](#Basic-Usage)
- [Tuples](#Tuples)
- [Structure of Arrays](#Structure-of-Arrays)
- [Array of Structures](#Array-of-Structures)
- [Trait record](#Trait-record)
- [Typing traits](#Typing-traits)
- [Direct Access](#Accessing-the-store-directly)

## Basic Usage

A trait can be created with a schema that describes the kind of data it will hold.

```js
const Position = trait({ x: 0, y: 0, z: 0 })
```

A schema supports primitive values and [tuples](#Tuples) with **no** nested objects or other arrays. In cases where the data needs to initialized for each instance of the trait, or complex structures are required, a callback initializer can be used.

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

Both schema-based and callback-based traits are used similarly, but they have different performance implications due to how their data is stored internally:

1. Schema-based traits use a Structure of Arrays (SoA) storage.
2. Callback-based traits use an Array of Structures (AoS) storage.

[Learn more about AoS and SoA here](https://en.wikipedia.org/wiki/AoS_and_SoA).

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

Adding the trait without its required values is a type error. With [assertions](asserts.md) enabled it also throws, and without them the value is left `undefined`.

```ts
// ❌ Both are type errors
entity.add(Ref)
entity.add(View({ visible: false }))
```

`Trait.record()` builds a record from the schema defaults and a required value has none. `View` returns a record with the required value `undefined` so that `get` out can fill it. However, `Ref` is nothing but its required value so no record can be built for it.

```ts
const view = View.record() // { object: undefined, visible: true }
entity.get(View, view) // { object: mesh, visible: true }

// ❌ A type error, and throws
Ref.record()
```

## Tuples

A tuple is a fixed-size field such as a vector, quaternion, matrix or Euler. Its default sets its length, and the field is stored by value like any other primitive. This works directly with math libraries built on plain arrays, like [pmndrs/math](https://github.com/pmndrs/math).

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

// Mutating a tuple in each is detected per component
world.query(Transform, Velocity).each((transform, velocity) => {
  vec3.scaleAndAdd(transform.position, transform.position, velocity.value, delta)
})
```

A tuple holds at least one value and only primitives. Use a callback initializer for anything else, such as a list that grows.

A tuple can mix numbers with other values, such as an Euler with its rotation order, `[0, 0, 0, 'xyz']`. Its pages then store values generically, so every number written to them allocates. This is fine for data read and set through entities, but slow in tight loops over `getPages`. Development builds [warn](warnings.md) when a trait has a mixed tuple. To keep it fast, move the other values to their own field, like `{ rotation: [0, 0, 0], order: 'xyz' }`.

## Structure of Arrays

Structure of Arrays (SoA) are schema-based traits.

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

## Array of Structures

Array of Structures (AoS) are callback-based traits.

When using a callback, each entity's trait data is stored as a single value in an array. This is useful for compatibility with third party libraries like Three and class instances. Put primitive data in a schema field. For unique lookup keys, define an [identifier](identifiers.md).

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

A trait's storage decides where its records live. Every plain trait starts in `'table'` storage. Entities that hold the same table traits share a table and sit in adjacent rows, which makes walking them fast. Adding or removing a table trait moves the entity's row to another table.

`'sparse'` storage keeps records by entity id instead. Adding or removing the trait moves nothing, and a walk looks up each entity. It suits traits that come and go often, such as a tag that toggles every few frames.

```js
const IsHovered = trait().setStorage('sparse')

IsHovered.storage // 'sparse'
```

Declare a storage before any world uses the trait and it stays as declared. `setStorage` throws once a world has used the trait.

A trait without a declared storage is left to the world. If its entities gain and lose it so often that moving rows costs more than table walks save, the world moves it to sparse storage. The move happens between operations, never inside `.each()` or a `world.defer` scope. Entities keep their values, no hook runs and no query gains or loses an entity. To keep a trait in tables whatever happens, declare `'table'`.

Machine states are always stored sparse, since the machine moves entities between them, and `setStorage` throws for them.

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

To read a SoA trait without allocating, pass a record you own. Koota fills it in place and returns it. `Trait.record()` creates one from the schema defaults with its own copy of every tuple, so make it once and reuse it. Relations have `record()` too, shaped by their store. AoS traits return their stored value, so they take no record.

```js
const transform = Transform.record() // allocates once

for (const entity of world.query(Transform)) {
  entity.get(Transform, transform) // refills it in place
  vec3.add(transform.position, transform.position, offset)
  entity.set(Transform, transform) // copies back without allocating
}
```

Note: A record from an earlier `get` works too!

Use `TraitRecord` to type this state.

```ts
const PositionRecord = TraitRecord<typeof Position>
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

## Accessing the store directly

`getStore` is deprecated. It returns the store of a trait whose rows are entity ids, bypasses Koota's guard rails, and throws for a trait with table storage. It remains for debugging where direct introspection of the store is needed. To read or write columns, use the [`getPages` API](../advanced/performance.md#modifying-trait-stores-directly) instead.

```js
// Returns SoA or AoS depending on the trait
const positions = getStore(world, Position)
```
