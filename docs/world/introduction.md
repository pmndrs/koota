---
title: World
description: World API
nav: 1
---

The world is where all data is stored. Each world has its own set of entities that do not overlap with another. Typically you only need one world.

```js
import { createWorld } from 'koota'

const world = createWorld()
```

## Spawning entities

Entities are created with `spawn`. Pass any number of traits to give the entity its data.

```js
// An empty entity
const entity = world.spawn()

// An entity with traits, with or without initial values
const player = world.spawn(Position({ x: 10, y: 10 }), Velocity, IsPlayer)

// Check if an entity is alive in this world
world.has(player) // true
```

## Finding entities

A query finds every entity that has a set of traits. See [queries](../query/introduction.md) for everything they can do.

```js
// A live view over the matching entities
const moving = world.query(Position, Velocity)

// The first match, or undefined
const player = world.queryFirst(IsPlayer)

// Look up one entity by an identifier
const boss = world.lookup(Name('boss'))

// A copy of every live entity in the world
world.entities
```

> [!NOTE]
> `world.entities` also lists entities that queries skip, such as the world's own entity and anything with `IsExcluded`. It is a copy, so editing it does nothing.

## World traits

Worlds can have traits, which is our version of a singleton. Use these for global resources like a clock.

```js
const Time = trait({ delta: 0, current: 0 })

// Create a world with any number of traits
const world = createWorld(Time)

// Add a trait to the world later
world.add(Config({ seed: 7 }))

// Check if the world has a trait
world.has(Time) // true

// Read the trait record
const time = world.get(Time)

// Set the trait and trigger a change event
world.set(Time, { current: performance.now() })

// Set can take a callback with the previous state passed in
world.set(Time, (prev) => ({
  current: performance.now(),
  delta: performance.now() - prev.current,
}))

// Set the value, or add the trait with the value if the world does not have it
world.upsert(Time, { current: performance.now() })

// Remove a trait from the world
world.remove(Time)
```

These methods mirror the [entity API](../entity/introduction.md). World traits do not appear in query results. Pass [`Global(Time)`](../advanced/query-modifiers.md#global) to a query to read one inside a walk, or on its own to visit the world once.

## Listening to changes

A world reports when traits are added, removed or changed, and when entities enter or exit a query. Each subscription returns a function that unsubscribes.

```js
const unsub = world.onAdd(Position, (entity) => {})
world.onRemove(Position, (entity) => {})
world.onChange(Position, (entity) => {})

// Entities starting or stopping to match a query
world.onEnter([Position, Velocity], (entity) => {})
world.onExit([Position, Velocity], (entity) => {})

unsub()
```

See [events](../advanced/events.md) for trait events and [query lifecycle](../query/introduction.md#query-lifecycle) for enter and exit.

## Deferring changes

`world.defer` runs a function and holds its structural changes until the function returns. Use it when a loop of your own spawns, adds, removes or destroys while it reads.

```js
const count = world.defer(() => {
  const dead = world.query(IsDead)
  // Each destroy is held, so the loop sees every entity
  for (const entity of dead) entity.destroy()
  return dead.length
})
```

Callback walks such as `each` already do this for you. See [changing the world inside a walk](../query/introduction.md#changing-the-world-inside-a-walk).

`world.whenSettled` is its counterpart for hooks. It wraps a callback so it runs once after the held changes have applied. See [reading the result](../advanced/events.md#reading-the-result-with-whensettled).

> [!NOTE]
> `spawn`, `add`, `remove`, `upsert`, `destroy` and machine `enter` apply in call order when the outermost scope ends. Bulk query commands resolve their matches when they run. A command whose entity was destroyed earlier is dropped. If a command throws, the rest still apply and the first error is rethrown.

A deferred `spawn` returns a reserved handle. Use it to build relationships or queue more commands. Until the spawn runs, the handle has no traits, `world.has(entity)` and `entity.isAlive()` return `false`, and queries and `world.entities` omit it. Pass initial values to `spawn` or use `upsert` because `set` and `markChanged` act immediately on existing traits.

```js
const parent = world.defer(() => {
  const parent = world.spawn(Position)
  world.spawn(Position, ChildOf(parent))
  parent.add(Velocity)
  return parent
})

world.query(ChildOf(parent)).length // 1
```

## Systems

A system is a unit of work that reads or updates the world. For example, a movement system updates positions based on velocity and elapsed time.

Wrap a function with `system()` to give it its own query views. The wrapper passes through extra arguments and the return value.

```js
import { system } from 'koota'

const updateMovement = system((world, speed) => {
  world.query(Position, R(Velocity, Global(Time))).each((position, velocity, time) => {
    position.x += velocity.x * time.delta * speed
  })
})

updateMovement(world, 2)
```

Your app decides when to call each system and in what order. When two wrapped systems use different callbacks on the same query, Koota can compile a separate loop for each one.

Selections and sorted views keep the original view's owner. A view created outside a system stays shared when used inside one. Calling another system temporarily switches to its views. On return or error, the outer system gets its own views back.

Systems still share query membership and tracking history. If two systems need to consume the same additions, changes or removals independently, give each its own `createAdded()`, `createChanged()` or `createRemoved()` reader.

> [!NOTE]
> Create each system once at module scope. The world keeps its query views until reset or destruction. In an async system, the scope ends at the first `await`.

You can query and update the world without a system. With `system()`, Koota can tell which system is using a query and optimize its loop independently.

In a class, `system` decorates a method that takes the world first. The method keeps its `this`, and every instance shares the one system.

```js
class Movement {
  speed = 2

  @system
  move(world, delta) {
    world.query(Position, R(Velocity)).each((position, velocity) => {
      position.x += velocity.x * this.speed * delta
    })
  }
}

const movement = new Movement()
movement.move(world, 1 / 60)
```

> [!NOTE]
> `@system` is a standard decorator. It does not work with TypeScript's `experimentalDecorators` option.

## Reset and destroy

```js
// Empty the world and keep using it
// Every entity is destroyed first, so onRemove hooks run and can still read world traits
// World traits and every hook are then dropped, so set them up again
// That includes the traits passed to createWorld
// Cannot run inside a walk, a hook or world.defer
world.reset()

// Destroy the world and everything in it, with the same hooks as a reset
// The world cannot be used again
world.destroy()
```

> [!NOTE]
>
> - Destroying a world is final. A destroyed world has no entities, its queries are empty, and `spawn` and `reset` throw. Removing a trait from or destroying one of its entities does nothing, so cleanup code is safe to run after the world is gone.
> - The React and Svelte hooks keep following a world through a reset. Subscriptions you made yourself, such as `world.onAdd` in an effect, are dropped with the rest.

## Inspecting a world

```js
// The world's unique ID
world.id

// Every trait registered in this world
world.traits

// Called for each trait the world registers from now on
world.onTraitRegister((trait) => {})
```

> [!NOTE]
> `world.traits` includes the backing traits of relations and identifiers. Reading one with `get` returns the key for an identifier and `undefined` for a relation, whose data is read with `entity.get(Link(target))`.
