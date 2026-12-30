---
title: Events
description: Reacting to changes in the world
nav: 9
---

Koota allows you to subscribe to add, remove, and change events for specific traits. Use them to keep things outside the world, such as a view, in step with it.

## Add, remove and change events

- `onAdd` triggers when a trait is added, after its initial value has been set.
- `onRemove` triggers when a trait is removed or its entity is destroyed, but before any data has been removed.
- `onChange` triggers after a trait is added, written with `set` or `upsert`, or flagged with `changed`. It also reports writes detected by `each`.

Each subscription returns a function that unsubscribes. Subscriptions only report future events.

```js
// Subscribe to Position changes
const unsub = world.onChange(Position, (entity) => {
  console.log(`Entity ${entity} changed position`)
})

// Subscribe to Position additions
world.onAdd(Position, (entity) => {
  console.log(`Entity ${entity} added position`)
})

// Subscribe to Position removals
world.onRemove(Position, (entity) => {
  // The data is still there to read
  console.log(`Entity ${entity} removed position`, entity.get(Position))
})

// Trigger events
const entity = world.spawn(Position)
entity.set(Position, { x: 10, y: 20 })
entity.remove(Position)

// Stop listening
unsub()
```

> [!NOTE]
>
> - Every `onRemove` runs before anything is removed. When `entity.remove(A, B)` or `entity.destroy()` takes several traits, each hook can still read all of them.
> - To key outside data by entity, such as a slot in a render buffer, store the key in a trait and free it in `onRemove`. An entity id is reused as soon as its entity is destroyed.

## Reading removed data

A removed trait's value is gone once the removal completes, and a destroyed entity keeps nothing. `onRemove` runs before that, for both `entity.remove()` and `entity.destroy()`, so it is where the value is read one last time.

```js
// Clean up as it happens
world.onRemove(Mesh, (entity) => {
  scene.remove(entity.get(Mesh))
})
```

A hook pushes each removal to you as it happens. To pull removals from a system instead, keep the data yourself from the hook. Where to keep it depends on whether the entity lives on.

### Pulling with living entities

Copy the data to another trait of the entity, then read it beside a [`Removed`](query-modifiers.md#removed) query.

```js
const LastPosition = trait({ x: 0, y: 0 })

// The hook copies the value as the trait leaves
world.onRemove(Position, (entity) => {
  entity.upsert(LastPosition, entity.get(Position))
})

// A system reads the copy of each entity that lost its Position
function leaveTrails(world) {
  world.query(LastPosition, Removed(Position)).each((last) => {
    leaveTrail(last.x, last.y)
  })
}
```

### Pulling with destroyed entities

A destroyed entity takes all of its traits with it, the copy included, and no query reports it, `Removed` included. Put the data in a queue on the world instead, held in a [world trait](../world/introduction.md).

```js
const MeshQueue = trait(() => [])

// The world holds the queue, and the hook fills it
world.add(MeshQueue)
world.onRemove(Mesh, (entity) => {
  world.get(MeshQueue).push(entity.get(Mesh))
})

// A system reads the queue and empties it
function disposeMeshes(world) {
  const queue = world.get(MeshQueue)
  for (const mesh of queue) mesh.dispose()
  queue.length = 0
}
```

> [!NOTE]
> The queue also gets the data of a trait removed from a living entity, so it covers both cases. Queue the data and not the entity, which can be gone by the time the queue is read.

## Per-entity events

The same hooks exist on entities and subscribe to only that entity's events.

```js
const entity = world.spawn(Position)

const unsub = entity.onChange(Position, (entity) => {
  console.log(`Position changed to ${entity.get(Position).x}`)
})

entity.onAdd(Position, (entity) => {})
entity.onRemove(Position, (entity) => {})
```

## Relation and identifier events

When subscribing to a relation, callbacks receive `(entity, target)` so you know which pair changed. For an identifier they receive `(entity, key)`.

```js
const Likes = relation()

world.onAdd(Likes, (entity, target) => {
  console.log(`Entity ${entity} likes ${target}`)
})

// Only pairs with this target
world.onAdd(Likes(apple), (entity, target) => {})
```

See [relation events](relations.md#relation-events) and [identifiers](identifiers.md#events) for more.

## Other events

- [Query lifecycle](../query/introduction.md#query-lifecycle) reports entities entering and exiting a query with `onEnter` and `onExit`.
- [Transition callbacks](machines.md#transition-callbacks) report every change of state in a machine.

## Change detection

`set` always triggers a change event. A walk with `each` triggers one for each entity whose values it changed.

```js
world.onChange(Position, (entity) => {})

// Entities whose position changed are reported when the walk ends
world.query(Position, Velocity).each((position, velocity) => {
  position.x += velocity.x
})
```

Values are compared shallowly, just like React. Tuples are compared per element, so a write to one element through a tuple cursor is detected. Other objects and arrays are only detected as changed if a new object or array is assigned. To mutate one in place, flag the change yourself with `changed`.

```js
import { Self } from 'koota'

const Inventory = trait({ items: () => [] })

// ❌ This change will not be detected since the array is mutated and will pass the comparison
world.query(Inventory).each((inventory) => {
  inventory.items.push(item)
})

// ✅ This change will be detected since a new array is created and the comparison will fail
world.query(Inventory).each((inventory) => {
  inventory.items = [...inventory.items, item]
})

// ✅ This change is manually flagged and we still get to mutate for performance
world.query(Inventory, Self).each((inventory, entity) => {
  inventory.items.push(item)
  entity.changed(Inventory)
})
```

> [!NOTE]
>
> - `each` only compares traits that something observes with `onChange`, `Changed` or `Where`. Walks over traits that nothing tracks skip the work.
> - A write to a column from `tables()` goes straight to storage and detects nothing. Call `entity.changed(Trait)` if something needs to know.
> - Wrap a trait in [`Read`](query-modifiers.md#read) to tell `each` it is only read.
> - An error thrown from an `each` callback aborts the walk. Earlier writes stay, and their change events are not guaranteed.

## Changing the world from a callback

A callback runs inside the operation that caused it. Structural changes it makes, such as adding or removing a trait, are deferred and apply once that operation completes. Data writes with `set` apply at once.

```js
// Removing Link(a) runs the hook, which queues the removal of Link(b)
// Link(b) leaves after Link(a) has fully left, and the hook runs again for it
world.onRemove(Link, (entity, target) => {
  if (target === a) entity.remove(Link(b))
})
```

## Reading the result with whenSettled

A callback sees the world in the middle of an operation. Wrap it with `world.whenSettled` to run it after pending structural changes finish instead. The callback receives no arguments.

```js
// Runs once after the child's parent has finished changing
const refresh = world.whenSettled(() => renderParent(child.targetFor(ChildOf)))

// Reuse the same callback to combine several subscriptions into one call
child.onAdd(ChildOf, refresh)
child.onRemove(ChildOf, refresh)
```

> [!NOTE]
> The callback runs synchronously, before the outermost operation returns. Outside of any walk, hook or `world.defer` it runs immediately. You can also call it yourself, under the same rules. Unsubscribing does not cancel a call that is waiting. Use it with the hooks of the world that made it.
