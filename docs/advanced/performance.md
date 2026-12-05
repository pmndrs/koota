---
title: Performance
description: Tips and options for added performance.
nav: 11
---

Performance, safety and readability are all tradeoffs. The standard patterns are plenty fast, but if you are interested in diving deeper here are some quick tips and patterns.

- [Modifying trait stores directly](#modifying-trait-stores-directly)
- [Query optimization](#query-optimization)

## Modifying trait stores directly

Use `eachRow()` to read or write native trait columns. The callback gets one column per trait in query or `select()` order, then a row that indexes every one of them. Tags and filters contribute no columns.

```js
const Position = trait({ x: 0 })
const Velocity = trait({ x: 1 })

world.query(Position, Velocity).eachRow((position, velocity, row) => {
  position.x[row] += velocity.x[row] * delta
})
```

No entity is passed and writes don't notify subscribers. Use `.each()` when you need either.

The columns must line up at one row, so the selected traits must share a [storage](../api/trait.md#storage) and the query must require each of them. A trait under `Or`, `Not` or `Removed` cannot be selected. Any trait can still filter, so use `select()` to pick the columns.

```js
const Heat = trait({ value: 0 }).setStorage('sparse')

// Heat filters. Position is the only column.
world
  .query(Position, Heat)
  .select(Position)
  .eachRow((position, row) => {
    position.x[row] = 0
  })
```

A tuple field's components start at the row times the tuple's length. Write them in place, or read and write with a math library's buffer helpers such as `vec3.fromBuffer` and `vec3.toBuffer`.

```js
const Transform = trait({ position: [0, 0, 0] })
const Velocity = trait({ value: [0, 0, 0] })

world.query(Transform, Velocity).eachRow((transform, velocity, row) => {
  const at = row * 3
  transform.position[at] += velocity.value[at] * delta
  transform.position[at + 1] += velocity.value[at + 1] * delta
  transform.position[at + 2] += velocity.value[at + 2] * delta
})
```

A row is only good with the columns handed to the same call, so don't keep either past the callback. Adds, removes and destroys made in the callback wait until the walk ends, as they do in `.each()`.

Walks promise no order. `.each()` and `eachRow()` visit entities in the order storage holds them, which can change after any structural change. Use `sortBy`, `sort` or an ordered relation when order matters.

## Query optimization

Consider these tips to optimize query performance.

### Create update functions once

An inline callback is created each time `each` is called, then reused for the entities in that walk. Define it once if the same function can be shared across calls.

```js
// Create the function once
const handleMove = (position, velocity) => {}

function updateMovement(world) {
  // Use it for each
  world.query(Position, Velocity).each(handleMove)
}
```

### Iterating entity handles

A query returns a cached live view over its entities. Use `for...of` on the view to keep the starting membership while adding or removing entities or traits. Each walk creates a cursor and reuses its result object for every entity.

```js
for (const entity of world.query(Position)) {
  if (entity.has(IsDead)) entity.destroy()
}
```

Read `query.entities` once to borrow the backing array without copying. Both indexed loops and `for...of` on this array use native array traversal.

```js
const query = world.query(Position)
const entities = query.entities

for (let i = 0, length = entities.length; i < length; i++) {
  draw(entities[i])
}
```

Treat the array as read-only. Finish the loop before running another query or changing membership. Use `toArray()` for an independent copy.

[Ordered views](../api/query.md#ordered-views) also expose `sorted.entities`. Reading it refreshes the order when needed, then returns the cached array. Read it once and finish the loop before another view access or changes to membership or sort data.
