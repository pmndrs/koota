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

The examples here read `delta` from outside for brevity. See [Write fast walk callbacks](#write-fast-walk-callbacks) for the form that walks fastest.

Every row needs a value in every column, so the query must require each selected trait. A trait under `Or`, `Not` or `Removed` cannot be selected, and neither can a `Global`. Any trait can still filter, so use `select()` to pick the columns.

```js
// Velocity filters. Position is the only column.
world
  .query(Position, Velocity)
  .select(Position)
  .eachRow((position, row) => {
    position.x[row] = 0
  })
```

A trait made from a callback hands over the list of its records, read as `records[row]`.

A tuple field's components start at the row times the tuple's length. Write them in place.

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

`eachRow()` promises no order and can visit entities in a different order than `.each()`. Use `sortBy`, `sort` or an ordered relation when order matters.

## Query optimization

Consider these tips to optimize query performance.

### Write fast walk callbacks

These hold for `each` and `eachRow`.

- **Create the callback once**, outside the system. An inline callback that reads a `const` or `let` from the code around it makes the walk several times slower.
- **Hand `each` frame values as arguments** with [`Global`](../api/query-modifiers.md#global). `eachRow` takes no `Global`, so keep them in an object the callback reads.
- **Keep running sums in an object field or a typed array.** Adding into a number variable outside the callback allocates at every entity. A plain array does not allocate but is slower than either.
- **In a nested walk, create the inner callback once.** It is otherwise created for every outer row. Keep the outer row's values in an object for it to read.

```js
// ❌ Created for each call, reads delta from outside and sums into a variable
function updateMovement(world) {
  const { delta } = world.get(Time)
  let distance = 0
  world.query(Position, Velocity).each((position, velocity) => {
    position.x += velocity.x * delta
    distance += velocity.x * delta
  })
  return distance
}

// ✅ Created once, takes delta as an argument and sums into a field
const total = { distance: 0 }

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

### Use `for...of` to break early

`each`, `eachRow` and `forEach` visit every entity. To stop at a match, loop with `for...of` and `break`.

```js
let target

for (const entity of world.query(Position, IsEnemy)) {
  if (entity.get(Position).x > 100) {
    target = entity
    break
  }
}
```

Each step costs far more than a step of `each` does. When the match is usually far into the query, a full `each` that records the match in an object is faster.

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
