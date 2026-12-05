---
title: Performance
description: Tips and options for added performance.
nav: 11
---

Performance, safety and readability are all tradeoffs. The standard patterns are plenty fast, but if you are interested in diving deeper here are some quick tips and patterns.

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
