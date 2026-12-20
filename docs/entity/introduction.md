---
title: Entity
description: Entity API
nav: 2
---

An entity is a numeric handle for a thing in your world. Its methods read and write traits in the world that spawned it. Always use it with that world, since another world can use the same number for a different entity.

```js
const entity = world.spawn(Position)
```

## Adding and removing traits

```js
// Add a trait with its default values
entity.add(Velocity)

// Add a trait with initial values
entity.add(Health({ current: 50 }))

// Check if the entity has a trait
entity.has(Velocity) // true

// Remove a trait
entity.remove(Velocity)
```

Several traits can be added in one call. Queries and events see the entity once every trait is in place.

```js
entity.add(Position, Velocity)
// A query for Position, Not(Velocity) receives no enter or exit
// An onAdd callback for Position can already read Velocity
```

## Reading and writing data

`get` returns the trait record for the entity, or `undefined` if it does not have the trait. `set` writes it and triggers a change event.

```js
// Read the trait record
const position = entity.get(Position)

// Write some or all of the fields
entity.set(Position, { x: 10, y: 10 })

// Set can take a callback with the previous state passed in
entity.set(Position, (prev) => ({
  x: prev.x + 1,
  y: prev.y + 1,
}))

// Set the value, or add the trait with the value if the entity does not have it
entity.upsert(Position, { x: 10 })
```

> [!NOTE]
> With [assertions](../advanced/asserts.md) enabled, `set` throws if the entity does not have the trait. Use `upsert` when it might not.

To read without allocating a new record each time, pass `get` a record you own. See [trait record](../trait/introduction.md#trait-record).

```js
const position = record(Position)

// Fills the record in place and returns it
entity.get(Position, position)
```

## Relations and identifiers

An entity can point at other entities with [relations](../advanced/relations.md) and carry keys with [identifiers](../advanced/identifiers.md). Both are read with `targetFor` and `targetsFor`.

```js
// The first target of a relation, or undefined
const parent = entity.targetFor(ChildOf)

// Every target of a relation
const items = entity.targetsFor(Contains)

// The key of an identifier, or undefined
const name = entity.targetFor(Name)
```

## Lifetime

```js
// Destroy the entity and everything it holds
entity.destroy()

// Check if the entity is still alive
entity.isAlive() // false
```

An entity is a number that packs an ID and a generation. The ID is reused after a destroy and the generation changes, so an old entity never reads as the new one.

```js
// The entity ID
const id = entity.id()

// The entity generation
const generation = entity.generation()

// Both at once, useful for debugging
const { entityId, generation } = unpackEntity(entity)
```

## Listening to one entity

The world's trait events also exist on an entity and report only that entity. See [events](../advanced/events.md).

```js
const unsub = entity.onChange(Position, (entity) => {
  console.log(`Position changed to ${entity.get(Position).x}`)
})

entity.onAdd(Position, (entity) => {})
entity.onRemove(Position, (entity) => {})
```

## World-first calls

Entity methods have a world form that takes the entity first. Both do the same work, so use whichever reads better where you are.

```js
world.add(entity, Position)
world.remove(entity, Position)
world.has(entity, Position)
world.get(entity, Position)
world.set(entity, Position, { x: 10, y: 10 })
world.upsert(entity, Position, { x: 10 })
world.changed(entity, Position)
world.targetFor(entity, Contains)
world.targetsFor(entity, Contains)
world.destroy(entity)

// entity.isAlive() is world.has with the entity alone
world.has(entity)

// Hooks take the entity first to listen to that entity alone
world.onChange(entity, Position, (entity) => {})
```

## Isolated worlds

Koota works without a compiler. Its shared runtime installs entity methods on `Number.prototype` and uses a table to find each entity's world. The [Vite plugin](../frameworks/vite.md#compiling-for-isolated-worlds) compiles the same calls for isolated worlds by default. Keep importing from `koota` when using the plugin.

For isolation without a compiler, import `createWorld` from `koota/isolated` and use explicit world methods. Libraries can support both modes by accepting the caller's world and using its methods.

```js
import { trait } from 'koota'
import { createWorld } from 'koota/isolated'

const world = createWorld()
const entity = world.spawn(Position)

// An entity is a bare id, so the world does the work
world.get(entity, Position)
AssetMachine.enter(world, entity, Loaded)

// ❌ Entities have no methods, in the types or at runtime
entity.get(Position)
```

> [!NOTE]
>
> - An isolated world owns everything it allocates, so it is freed when you drop the last reference. Other worlds are held by the shared table until `world.destroy()` is called.
> - Each isolated world numbers its entities from zero, so an entity only means something to the world that spawned it.
> - An isolated world keeps the same row order whatever else reads it, unless a reader calls `tables()`.
> - Importing `koota/isolated` removes the methods from the `Entity` type across the whole program. Everything else is imported from `koota` as usual, and the React and Svelte bindings work unchanged.
> - Use one mode throughout the app. Mixing shared and isolated worlds can send an entity call to the wrong world.
