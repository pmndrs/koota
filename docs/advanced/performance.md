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

### Write fast walk callbacks

These hold for `each`, `eachRow` and `forEach`.

- **Create the callback once**, outside the system. An inline callback that reads a `const` or `let` from the code around it makes the walk up to several times slower.
- **Hand `each` frame values as arguments** with [`Global`](../api/query-modifiers.md#global). `eachRow` and `forEach` take no `Global`, so keep them in an object the callback reads.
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

Each step costs several times what a step of `each` does. When the match is usually far into the query, a full `each` that records the match in an object is faster.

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
