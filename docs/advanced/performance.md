---
title: Performance
description: Tips and options for added performance.
nav: 11
---

Performance, safety and readability are all tradeoffs. The standard patterns are plenty fast, but if you are interested in diving deeper here are some quick tips and patterns.

- [Modifying trait stores directly](#modifying-trait-stores-directly)
- [Query optimization](#query-optimization)

## Modifying trait stores directly

Use `getPages()` to read or write native trait columns. Each page gives you `stores` in query or `select()` order. `indices[s][i]` locates `entities[i]` in the corresponding `stores[s]`. Tags and filters contribute no columns.

```js
const Position = table(trait({ x: 0 }))
const Velocity = table(trait({ x: 1 }))
const moving = world.query(Position, Velocity)

for (const {
  start,
  entities,
  stores: [p, v],
  indices: [pi, vi],
} of moving.getPages()) {
  if (start !== undefined) {
    const end = start + entities.length
    for (let row = start; row < end; row++) p.x[row] += v.x[row] * delta
  } else {
    for (let i = 0; i < entities.length; i++) p.x[pi[i]] += v.x[vi[i]] * delta
  }
}
```

`start` gives the first row when all selected columns can be walked consecutively. Zero is a valid start. The indexed loop works for every page, including mixed storage. On a scattered page, `pi === vi` means one offset lookup serves both stores. Treat the arrays as borrowed and their indices as read-only. Page order follows storage. Use `.each()` when callback order or automatic change notifications matter.

Wrap a trait with `table()` before registering it to store its data in packed rows. Ordinary traits use sparse storage. `.each()` chooses its iterator from the projected data. Table traits advance through consecutive packed rows in view order. Sparse traits bind columns per entity page. A projection that reads both gathers table rows while keeping sparse columns bound. Filtering a table trait with a sparse tag still uses the table iterator.

A tuple field's components start at the offset times the tuple's length. Write them in place, or read and write with a math library's buffer helpers such as `vec3.fromBuffer` and `vec3.toBuffer`.

```js
const Transform = trait({ position: [0, 0, 0] })
const Velocity = trait({ value: [0, 0, 0] })

for (const {
  stores: [transform, velocity],
  indices: [ti, vi],
} of world.query(Transform, Velocity).getPages()) {
  for (let i = 0; i < ti.length; i++) {
    const t = ti[i] * 3,
      v = vi[i] * 3
    transform.position[t] += velocity.value[v] * delta
    transform.position[t + 1] += velocity.value[v + 1] * delta
    transform.position[t + 2] += velocity.value[v + 2] * delta
  }
}
```

Query each frame and finish the loop before adding or removing traits or entities. Direct writes don't notify subscribers. Call `entity.changed(Trait)` when you need notifications.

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
