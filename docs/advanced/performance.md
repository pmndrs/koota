---
title: Performance
description: Tips and options for added performance.
nav: 11
---

Performance, safety and readability are all tradeoffs. The standard patterns are plenty fast, but if you are interested in diving deeper here are some quick tips and patterns.

- [Modifying trait stores directly](#modifying-trait-stores-directly)
- [Query optimization](#query-optimization)

## Modifying trait stores directly

Use `getPages()` to read or write native trait columns. Each page gives you `stores` in query or `select()` order, the `entities` on the page and their `count`. `indices[s][i]` is the row of `entities[i]` in `stores[s]`. Tags and filters contribute no columns.

```js
const Position = trait({ x: 0 }, { storage: 'table' })
const Velocity = trait({ x: 1 }, { storage: 'table' })
const moving = world.query(Position, Velocity)

for (const {
  stores: [p, v],
  indices: [pi, vi],
  count,
} of moving.getPages()) {
  for (let i = 0; i < count; i++) {
    p.x[pi[i]] += v.x[vi[i]] * delta
  }
}
```

This loop works for every storage. When the rows of a page are consecutive, the page also gives `start`. Then `entities[i]` is at row `start + i` in every store and the loop needs no index arrays.

```js
for (const page of moving.getPages()) {
  const [p, v] = page.stores
  if (page.start === undefined) continue // Use the indexed loop above.
  for (let row = page.start, end = row + page.count; row < end; row++) {
    p.x[row] += v.x[row] * delta
  }
}
```

Loop to `count`, not to `entities.length`. A page of table rows can borrow the table's own entity list, which grows when an entity is spawned into that table. Treat every array as borrowed, and write only to the columns.

Define a trait with `{ storage: 'table' }` to store its data in packed rows. Entities that hold the same set of table traits share a table and sit in adjacent rows, so adding or removing a table trait moves the entity's row. The default, `'sparse'`, stores a trait by entity id, so its rows never move. Keep tags that toggle often sparse. A trait's storage is fixed when it is defined and can be read as `Position.storage`.

A query whose required and excluded table traits decide its result, such as `world.query(Position, Velocity)`, is walked table by table by both `.each()` and `getPages()`. A few entities outside the query in those tables, such as excluded ones, are stepped over. A query that a sparse trait narrows further is walked entity by entity, and each entity's row is looked up.

Walks promise no order. `.each()` and `getPages()` visit entities in the order storage holds them, which can change after any structural change. Use `sortBy`, `sort` or an ordered relation when order matters.

A table trait's value is not kept after the trait is removed or its entity is destroyed. A `Removed` query still lists the entity, but it cannot read the old value.

A tuple field's components start at the offset times the tuple's length. Write them in place, or read and write with a math library's buffer helpers such as `vec3.fromBuffer` and `vec3.toBuffer`.

```js
const Transform = trait({ position: [0, 0, 0] })
const Velocity = trait({ value: [0, 0, 0] })

for (const {
  stores: [transform, velocity],
  indices: [ti, vi],
  count,
} of world.query(Transform, Velocity).getPages()) {
  for (let i = 0; i < count; i++) {
    const t = ti[i] * 3,
      v = vi[i] * 3
    transform.position[t] += velocity.value[v] * delta
    transform.position[t + 1] += velocity.value[v + 1] * delta
    transform.position[t + 2] += velocity.value[v + 2] * delta
  }
}
```

Query each frame and hold pages only until the next structural change. Inside `world.defer` adds, removes and destroys wait until the scope ends, so pages stay valid for the whole scope and an entity spawned meanwhile lands past `count`. Direct writes don't notify subscribers. Call `entity.changed(Trait)` when you need notifications.

## Query optimization

Consider these tips to optimize query performance.

### Write fast walk callbacks

Create the callback once and keep what it reads and sums in objects. This holds for `each` and `eachRow`.

```js
// ❌ An inline callback that reads a const from outside walks several times slower
// and a sum kept in a variable outside it allocates at every entity
function updateMovement(world) {
  const { delta } = world.get(Time)
  let distance = 0
  world.query(Position, Velocity).each((position, velocity) => {
    position.x += velocity.x * delta
    distance += velocity.x * delta
  })
  return distance
}

// ✅ Sum into an object field or a typed array
const total = { distance: 0 }

// ✅ Create the callback once
// Global hands each the frame value as an argument
// eachRow takes no Global, so it reads such values from an object like total
const move = (position, velocity, time) => {
  const step = velocity.x * time.delta
  position.x += step
  total.distance += step
}

function updateMovement(world) {
  total.distance = 0
  world.query(Position, R(Velocity, Global(Time))).each(move)
  return total.distance
}
```

In a nested walk the inner callback is the one to create once, with the outer row's values kept in an object for it to read.

### Use `for...of` to break early

`each`, `eachRow` and `forEach` visit every entity. Use `for...of` to stop at a match.

```js
let target

// A step costs far more than a step of each does, so walk with each
// and record the match when it is usually far into the query
for (const entity of world.query(Position, IsEnemy)) {
  if (entity.get(Position).x > 100) {
    target = entity
    break
  }
}
```

### Iterating entity handles

A query returns a cached live view over its entities. Use `for...of` on the view to keep the starting membership while adding or removing entities or traits. Each walk creates a cursor and reuses its result object for every entity.

```js
for (const entity of world.query(Position)) {
  if (entity.has(IsDead)) entity.destroy()
}
```

A query hands out no array of its own. Call `toArray()` for a copy to index.

```js
const entities = world.query(Position).toArray()

for (let i = 0, length = entities.length; i < length; i++) {
  draw(entities[i])
}
```

[Ordered views](../api/query.md#ordered-views) also expose `sorted.entities`. Reading it refreshes the order when needed, then returns the cached array. Read it once and finish the loop before another view access or changes to membership or sort data.
