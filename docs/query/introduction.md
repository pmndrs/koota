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
> `eachRow` needs every selected trait on every entity, so it cannot select a trait under `Or` or `Not`, a `Global`, or traits of different [storage](../trait/introduction.md#storage). The columns and the row are only good inside the callback.

Use an [ordered view](#ordered-views) or an [ordered relation](../advanced/relations.md#ordered-relations) when order matters.

### Whole tables

`eachTable` calls you once per nonempty matching table. The selected columns come first, followed by a borrowed table object. Rows start at zero in each table. `count` is the number of rows to process, `entities[i]` is the entity at row `i`, and `offset` counts rows in earlier tables.

For example, upload [typed columns](../trait/introduction.md#typed-numeric-columns) to a WebGPU buffer without packing a second array.

```js
const Position = trait({ xy: f32([0, 0]) })

world.query(R(Position)).eachTable(({ xy }, { count, offset }) => {
  // Each position takes eight bytes. The source length counts floats.
  device.queue.writeBuffer(buffer, offset * 8, xy, 0, count * 2)
})
```

The query must match whole tables and require every selected column. Table tags and `Not` on table traits can filter entire tables. The first `eachTable` on a query [pins](../trait/introduction.md#specifying-storage) its traits to table storage, and throws if one of them is already sparse. Use `eachRow` for sparse filters, `Where`, tracking queries or sorted results. Read a `Global` from the world before the walk.

As with `eachRow`, writes bypass change detection. Adds, removals and destroys wait until the walk ends. Spawns are immediate and join the next walk. Use `count` even when an array has spare capacity, and read the columns again after a spawn that might grow a table. Keep the table and its columns only for the callback.

## Select traits on queries for updates

`select` chooses which traits to fetch for `each`, `eachRow` and `eachTable`. This can be useful if your query is wider than the data you want to modify.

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

## Fast per-entity data access

`access` is a low-level, lean API for reading, writing and checking one trait per entity as fast as possible. Create it once at module level for a data trait and pass the world on each call. One access works across worlds.

```js
import { access, record } from 'koota'

const positions = access(Position)

// Read a snapshot for schema traits, or the stored value for factory traits
const position = positions.read(world, entity)

// Fill a record you own without allocating
const out = record(Position)
positions.readInto(world, entity, out)

// Write a value and emit a change event, as set does
positions.write(world, entity, { x: 4, y: 0 })

// Check membership when the trait may be missing
if (positions.has(world, entity)) positions.readInto(world, entity, out)
```

`read`, `readInto` and `write` assume the entity holds the trait. Development builds throw `[TRAIT_PRESENT]` when it does not and production builds skip the check.

> [!NOTE]
> In the future, Koota will auto-optimize `entity` and `world` calls like `get`, `set` and `has` by inlining them with `access`. Until then, reach for `access` directly in hot paths.

## Reading other entities from a query

A query view's `get` reads the query's selected traits for one entity in it, such as a relation target or a neighbor found during a walk. Keep the view and call it with an entity. It reads as fast as `access` and reads several traits with one lookup.

```js
const bodies = world.query(Position, Mass)

// One trait reads as a record, several as a tuple in query order
const [position, mass] = bodies.get(entity)

// Pass a previous result to refill it without allocating
const out = bodies.get(entity)
bodies.get(other, out)

// Read the target of a relation during a walk
world.query(Velocity, Orbits('*')).each((velocity, center) => {
  const [position, mass] = bodies.get(center, out)
})
```

`get` assumes the entity is in the query, so check with `bodies.has(entity)` when it may not be. Development builds throw `[VIEW_MEMBER]` when it is not and production builds skip the check. A query of one trait takes a `record(Trait)` as its output.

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

## Adding and removing traits on query matches

`add` and `remove` change the traits of every entity that currently matches a query. Entities stored together move together, so this is much faster than a loop over the entities. A match that already holds an added trait keeps its value.

```js
// Give every body a sprite
world.query(Position, Not(Sprite)).add(Sprite)

// Pass a value as you would to an entity
world.query(IsEnemy).add(Health({ current: 50 }), IsHostile)

world.query(IsBurning).remove(IsBurning)
```

> [!NOTE]
> The matches are captured once. Inside a walk, a hook or `world.defer` the changes are deferred like any other. When a hook or a query subscriber listens to one of the traits, the entities change one by one and every event fires as usual.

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
> A write made outside any walk, hook or `world.defer` delivers its query events before it returns. Inside one, the events are delivered when the outermost scope ends. A callback that throws does not cancel the events still waiting. They are delivered and the first error is rethrown. A write made outside those scopes may deliver its events one at a time, and there a callback that throws ends that write's delivery.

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

An ordered view is a query view that keeps an order, so it does everything a query view does. `sorted.add(IsSelected)`, `sorted.remove(IsSelected)` and `sorted.destroyAll()` reach every entity, in order wherever a hook can tell. Only `eachTable` ignores the order, since tables are visited as they are stored.

An ordered view walks rows with `eachRow` too, in its order. It has the same needs as a query's `eachRow`.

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
