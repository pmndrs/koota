---
title: Query
description: Query API
nav: 4
---

A Koota query is a lot like a database query. Parameters define how to find entities and efficiently process them in batches. Queries are the primary way to update and transform your app state, similar to how you'd use SQL to filter and modify database records.

## Defining queries

Pass traits and other conditions directly to query a world.

```js
function updateMovement(world) {
  world.query(Position, Velocity).each((pos, vel) => {})
}
```

Use `createQuery` to define a query once and reuse it across worlds. Each world creates its own instance on first use.

```js
const movementQuery = createQuery(Position, Velocity)

function updateMovement(world) {
  world.query(movementQuery).each((pos, vel) => {})
}
```

[Query modifiers](../advanced/query-modifiers.md) such as `Not` and `Or` refine what a query matches.

## Walking a query

A query can be walked with `each` to get a record per trait for each entity. Writes are detected automatically.

```js
// Records come in query order, then the entity and its index
world.query(Position, Velocity).each((position, velocity, entity, index) => {
  // onChange and Changed see this write
  position.x += velocity.x
})
```

> [!NOTE]
> The records are borrowed for the callback and are only valid inside it. Call `entity.get(Position)` to keep a snapshot.

For a dense walk of data, iterating columns is faster. `eachRow` is a lean, column based walk. It passes no entity and its writes are not detected.

```js
// Columns come in query order, then the row that indexes them all
world.query(Position, Velocity).eachRow((position, velocity, row) => {
  position.x[row] += velocity.x[row]
})

// A tuple field is written in place, starting at the row times its length
world.query(Transform).eachRow((transform, row) => {
  transform.position[row * 3] += 1
})
```

> [!NOTE]
> `eachRow` needs every selected trait on every entity, so it cannot select a trait under `Or`, `Not` or `Removed`, or a `Global`. The columns and the row are only good inside the callback.

Neither walk promises an order. Use an [ordered view](#ordered-views) or an [ordered relation](../advanced/relations.md#ordered-relations) when order matters.

## Select traits on queries for updates

Query filters entity results and `select` is used to choose what traits are fetched for `each` and `eachRow`. This can be useful if your query is wider than the data you want to modify.

```js
// The query finds all entities with Position, Velocity and Mass
world
  .query(Position, Velocity, Mass)
  // And then select only Mass for updates
  .select(Mass)
  // Only mass will be used in the loop
  .each((mass) => {
    // We are going blackhole
    mass.value += 1
  })
```

## Fast random access to entity data

A view lets you efficiently read entity data out of walk order. For example, a follower can look up its target's position directly.

```js
const Follows = relation({ exclusive: true })
const leader = world.spawn(Position({ x: 3 }), Velocity)
const follower = world.spawn(Position, Follows(leader))

const positions = world.query(Position)
// Match followers whose target also has Position
const followers = world.query(Position, Follows(Position))

followers.each((position, target) => {
  const targetPosition = positions.get(target)
  position.x += (targetPosition.x - position.x) * 0.1
})
```

Schema traits return snapshots you can keep. Factory traits return their stored values. To reuse a schema record or a result tuple, pass it as the output.

```js
// When a view includes relation targets or world traits, select the entity traits to read
const position = followers.select(Position).get(follower)

// Several traits return a tuple in selection order
const [leaderPosition, velocity] = world.query(Position, Velocity).get(leader)

// Reuse one record across lookups
const out = Position.record()
positions.get(leader, out)
positions.get(follower, out)
```

A removal query can read the last value of a removed trait.

```js
const Removed = createRemoved()
leader.remove(Position)
world.query(Removed(Position)).get(leader).x // 3, the retained position

const selected = world.query(Or(Position, Velocity)).select(Position)
selected.has(leader) // true because the leader still has Velocity
selected.get(leader) // Throws [TRAIT_PRESENT] because Position is missing
```

## Changing the world inside a walk

Structural changes made inside a walk are deferred until the walk ends. Adds, removes and destroys apply in call order once every entity has been visited, so each one is visited with its traits intact.

```js
world.query(Health).each((health, entity) => {
  if (health.current <= 0) entity.destroy()

  // The destroy is held until the walk ends
  entity.isAlive() // true
})
```

Data writes with `set` and new entities from `spawn` are not deferred. A spawned entity joins the query the next time it runs.

> [!NOTE]
> A trait added inside a walk is not present until the walk ends, so pass its value to `add` or use `upsert` instead of following `add` with `set`. Give each deferred `add` its own value object, since the value is read when the add applies.

## Query results are live views

A query result is a live view over the entities that match. It hands out no array of its own, so visit its entities with a walk or `for...of`, or call `toArray()` for a copy.

```js
const entities = world.query(Position)

entities.length
entities.first

// Visit each entity
for (const entity of entities) {
  draw(entity)
}

// The same with a callback
entities.forEach((entity) => draw(entity))

// Build a new array from the entities
const ids = entities.map((entity) => entity.id())

// The view changes with the world, copy it to keep it
const kept = entities.toArray()
```

A `for...of` loop is your own loop and defers nothing, so its changes apply at once. Wrap it in [`world.defer`](../world/introduction.md#deferring-changes) to defer them the way a walk does.

```js
// Changes in a for of loop apply at once
for (const entity of entities) {
  if (entity.has(IsDead)) entity.destroy()
}

// world.defer holds them until the function returns
world.defer(() => {
  for (const entity of entities) if (entity.has(IsDead)) entity.destroy()
})
```

## Relation targets in each

A [relation](../advanced/relations.md) in a query can hand `each` the targets it finds. They come in query order, alongside trait records and before the entity.

```ts
const ChildOf = relation({ exclusive: true })
const Contains = relation()

world.query(Position, ChildOf('*'), Contains('*')).each((position, parent, contents, entity) => {
  // parent is an Entity, contents is a readonly Entity[]
})

world.query(Position, ChildOf(parent)).each((position, child) => {
  // parent is already known, so the callback receives position and child
})
```

An exclusive relation passes one `Entity`. Any other relation passes a read only array. A pair with a concrete target only filters and passes nothing.

| Pair                                        | Exclusive | Non-exclusive                           |
| ------------------------------------------- | --------- | --------------------------------------- |
| `Relation('*')`                             | `Entity`  | `readonly Entity[]`                     |
| `Relation(Trait, ...)` or `Relation(query)` | `Entity`  | `readonly Entity[]` of matching targets |
| `Relation(entity)`                          | none      | none                                    |
| Pair inside a modifier                      | none      | none                                    |

> [!NOTE]
> The arrays hold until the callback returns and must not be written to. Copy with `contents.slice()` to keep one. Use `select` to skip reading targets, or `forEach` for entities only. Pairs with stores pass their targets, not a record.

## Query all entities

To get all queryable entities you simply query the world with no parameters.

```js
const allEntities = world.query()
```

This differs from `world.entities` which includes all entities, even system ones. Koota excludes its internal system entities from queries to keep userland queries from being polluted.

## Excluding entities from queries

Any entity can be excluded from queries by adding the built-in tag `IsExcluded` to it. System entities get this tag added to them so that they do not interfere with the app.

```js
const entity = world.spawn(Position)
// This entity can no longer be queried
entity.add(IsExcluded)

const query = world.query(Position)
query.toArray().includes(entity) // This will always be false
```

## Destroying query matches

`destroyAll` destroys every entity that currently matches a query.

```js
world.query(IsDead).destroyAll()
```

> [!NOTE]
> The matches are captured once, so an entity that starts matching during the call is not destroyed. Relation cascades still run and can destroy entities outside the query. Inside a walk, a hook or `world.defer` the destroys are deferred like any other.

## Query lifecycle

Entities enter a query when they start matching and exit when they stop matching. Use `world.onEnter` and `world.onExit` with a query or an array of query parameters. Both return unsubscribe functions and report future events without replaying existing matches.

```js
const moving = createQuery(Position, Velocity)
const stopEnter = world.onEnter(moving, (entity) => startMoving(entity))
const stopExit = world.onExit(moving, (entity) => stopMoving(entity))

world.onEnter([Renderable, Not(Hidden)], (entity) => mount(entity))
world.onExit([Renderable, Not(Hidden)], (entity) => unmount(entity))

stopEnter()
stopExit()
```

Entry and exit describe query membership. Adding `Hidden` makes an entity exit `[Renderable, Not(Hidden)]`, and removing `Hidden` makes it enter. Trait changes, relation target changes and identifier changes can all affect membership.

> [!NOTE]
> A write made outside any walk, hook or `world.defer` delivers its query events before it returns. Inside one, the events are delivered when the outermost scope ends. A callback that throws does not cancel the events still waiting. They are delivered and the first error is rethrown.

## Ordered views

A query promises no order. Use `sortBy` to order a query by a numeric key from one trait.

```ts
const byX = (position: Readonly<{ x: number }>) => position.x
const sorted = world.query(Position, Velocity).sortBy(Position, byX)

sorted.each((position, velocity) => {
  console.log(position.x, velocity.x)
})
```

Keys sort ascending, so return a negative key for descending order. The order refreshes on the next access after an entity enters or exits or the key trait is written.

> [!NOTE]
> Keep the selector function stable, since views are cached by selector identity. Treat the value it is given as read only, and return a number other than `NaN`. Every entity must have the key trait.

Use `sort` for a custom entity comparator. Pass the traits read by the comparator in the dependency array so the order refreshes when they are written.

```ts
const query = world.query(Position)
const sorted = query.sort(
  (a: Entity, b: Entity) => a.get(Position)!.x - b.get(Position)!.x,
  [Position]
)

sorted.each((position) => {
  console.log(position.x)
})
```

> [!NOTE]
> Omit the dependency array or pass `[]` to sort on every access. An active walk keeps its starting order. During the walk, `sorted.has(entity)` follows the base query’s current membership, even if an entity stops matching a `Where` predicate.

An ordered view walks rows with `eachRow` too, in its order. It needs every selected trait on every entity, as on a query.

```js
sorted.eachRow((position, row) => {
  position.x[row] += 1
})
```

An ordered view has an order, so it can hand out its entities as an array. `sorted.entities` refreshes the order when needed, then returns the cached array without a copy.

```js
// Read it once before the loop
const entities = sorted.entities

for (let i = 0, length = entities.length; i < length; i++) {
  draw(entities[i])
}

// One entity by its place in the order
sorted.at(0)
```

Treat the array as read only, and finish reading it before accessing the view again. Call `toArray()` for a copy you own.

Call `invalidate()` after changing external data the order depends on. The order refreshes on the next access.

```js
sorted.invalidate()
```
