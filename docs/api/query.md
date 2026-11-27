---
title: Query
description: Query API
nav: 5
---

A Koota query is a lot like a database query. Parameters define how to find entities and efficiently process them in batches. Queries are the primary way to update and transform your app state, similar to how you'd use SQL to filter and modify database records.

Query results are live views of entity handles. A query promises no order, and the order of a walk can change after any structural change. Sort the query or use an ordered relation when order matters. Use `map((entity, index) => value)` to build a new array in view order, or `toArray()` to copy the entities. Callback walks, `each`, `forEach` and `map`, defer structural changes. Adds, removes, destroys and machine transitions made inside apply in call order when the outermost walk ends, so each row keeps its entity, traits and relation targets while it is visited. Reads inside the walk see the world as it was when the walk started plus any data writes and spawned entities, so `has` still reports a trait whose removal is pending and `isAlive` still reports an entity whose destroy is pending. Spawning is immediate and the new entity joins the next run. A trait added inside a walk is not present until the walk ends, so pass its value to `add` or use `upsert` instead of following `add` with `set`. A deferred call reads its arguments when it applies, so give each deferred `add` its own value object. A `for...of` loop is your own loop and defers nothing. Changes made in its body apply at once and the loop keeps the sequence it started with, so it can reach an entity destroyed earlier in the loop. Wrap a `for...of` or indexed loop in `world.defer` to defer its changes the way a walk does. Guard stale handles with `entity.isAlive()` when retaining a copy.

`each` passes each selected trait as its own argument followed by the entity and index. On a schema trait, `Object.keys(value)` lists its fields and `{ ...value }` reads their current values. The record and its tuple arrays are borrowed for the callback. Use `entity.get(Trait)` to keep a snapshot with independent tuple arrays.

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

## Query lifecycle

`world.onEnter(query, callback)` observes entities starting to match a query. `world.onExit(query, callback)` observes entities stopping matching. Both accept a query or an array of query parameters and return an unsubscribe function. Subscriptions report future events and do not replay existing matches.

```ts
const moving = createQuery(Position, Velocity)
const stopEnter = world.onEnter(moving, (entity) => startMoving(entity))
const stopExit = world.onExit(moving, (entity) => stopMoving(entity))

world.onEnter([Renderable, Not(Hidden)], (entity) => mount(entity))
world.onExit([Renderable, Not(Hidden)], (entity) => unmount(entity))

stopEnter()
stopExit()
```

Entry and exit describe query membership. Adding `Hidden` makes an entity exit `[Renderable, Not(Hidden)]`, and removing `Hidden` makes it enter. Trait changes, relation target changes and identifier changes can all affect membership.

A write updates dependent query results before it delivers query callbacks. A write made outside any walk, hook or `world.defer` delivers its query events before it returns. Inside one of those scopes, a query callback included, `spawn`, `set` and `changed` still apply at once and update live views, and their query events are delivered with the deferred changes when the outermost scope ends. Structural changes such as `add`, `remove` and `destroy` are deferred as in any hook and apply at that same point. A callback that throws does not cancel the events still waiting. They are delivered and the first error is rethrown.

Trait `onAdd` and `onRemove` hooks retain their own lifecycle timing.

Tracking queries using `Added`, `Removed` or `Changed` retain their tracking semantics. Their events describe the tracking query, not a history of every mutation.

## Query all entities

To get all queryable entities you simply query the world with no parameters.

```js
const allEntities = world.query()
```

This differs from `world.entities` which includes all entities, even system ones. Koota excludes its internal system entities from queries to keep userland queries from being polluted.

## Destroying query matches

`world.query(IsDead).destroyAll()` destroys the live entities in the current result. It captures the handles once, in view order. A removal hook can spawn another match without extending that list. Relation cascades still run and can destroy dependents outside the query.

Inside a walk, a hook, or `world.defer`, destruction is queued at the point of the call. Selected and sorted views use their current sequence. Tracking views use their exposed batch. Handles that have already died are skipped. If a removal hook throws, the remaining handles and queued work run before the first error is rethrown.

Ordinary hooks run as each entity is destroyed and can observe earlier removals. Use `whenSettled(fn)` to coalesce notifications and read the world after pending changes finish.

A view becomes empty when its world resets or is destroyed. If a concrete relation target dies and Koota discards the query, its held views also become empty. Run the query again to get its current matches.

## Excluding entities from queries

Any entity can be excluded from queries by adding the built-in tag `IsExcluded` to it. System entities get this tag added to them so that they do not interfere with the app.

```js
const entity = world.spawn(Position)
// This entity can no longer be queried
entity.add(IsExcluded)

const query = world.query(Position)
query.toArray().includes(entity) // This will always be false
```

## Walking a query

A query can be walked with `each` to get a record per trait for each entity. Writes are detected automatically. Structural changes such as add, remove and destroy are deferred to the end of the walk.

```js
// Records come in query order, then the entity and its index
world.query(Position, Velocity).each((position, velocity, entity, index) => {
  // onChange and Changed see this write
  position.x += velocity.x
})
```

For a dense walk of data, iterating columns is faster. `eachRow` is a lean, column based walk. It passes no entity and its writes are not detected. The query must require each selected trait, so it cannot select a trait under `Or`, `Not` or `Removed`, or a `Global`. Structural changes are deferred as in `each`.

```js
// Columns come in query order, then the row that indexes them all
world.query(Position, Velocity).eachRow((position, velocity, row) => {
  position.x[row] += velocity.x[row]
})

// A tuple field is written in place, starting at the row times its length
world.query(Transform).eachRow((transform, row) => {
  transform.position[row * 3] += 1
})

// Any trait can still filter, select picks the columns
world
  .query(Position, Velocity)
  .select(Position)
  .eachRow((position, row) => {
    // Only good inside the callback, so don't keep the columns or the row
    position.x[row] = 0
  })
```

Neither walk promises an order, so use `sortBy`, `sort` or an ordered relation when order matters. See [Write fast walk callbacks](../advanced/performance.md#write-fast-walk-callbacks) to get the most out of either walk.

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

## Relation targets in each

`each` passes targets discovered by wildcard and target-query pairs in query order, alongside trait records and before the source entity and index. Exclusive relations pass an `Entity`. Non-exclusive relations pass a read only array. Concrete `R(entity)` pairs only filter and contribute no callback argument.

| Pair                          | Exclusive | Non-exclusive                           |
| ----------------------------- | --------- | --------------------------------------- |
| `R('*')`                      | `Entity`  | `readonly Entity[]`                     |
| `R(Trait, ...)` or `R(query)` | `Entity`  | `readonly Entity[]` of matching targets |
| `R(entity)`                   | none      | none                                    |
| Pair inside a modifier        | none      | none                                    |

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

Arrays are read only and hold until the callback returns. A wildcard pair passes the relation's own list, so writing to it corrupts the relation. Copy with `contents.slice()` to keep one. Structural changes to any entity wait until the outermost walk ends.

Use `select` to skip reading targets, or `forEach` for entities only. Pairs with stores pass their targets, not a record. `eachRow` keeps its trait only layout.

## Direct entity access

A query hands out no array of its own. Visit its entities with `for...of` or a callback walk, or call `toArray()` for a copy to index.

```js
const entities = world.query(Position).toArray()

for (let i = 0, length = entities.length; i < length; i++) {
  draw(entities[i])
}
```

Treat the array as read-only. Finish the loop before running another query or changing membership. Use the view's traversal methods when the loop adds or removes entities or traits, or `toArray()` for an independent copy.

## Direct page access

Use `query.getPages()` to read or write native trait arrays directly. A page exposes `stores` and a matching tuple of `indices` arrays in selection order. The index arrays work for every page. The optional dense-loop hint `start` gives the first physical row when every store uses consecutive rows. For a callback in view order, `.each()` automatically selects a sparse, table or mixed iterator from the projected data. See [Modifying trait stores directly](../advanced/performance.md#modifying-trait-stores-directly) for the page shape, iteration pattern, and change notification behavior.

## Ordered views

Use `sortBy` to order a query by a numeric key from one trait.

```ts
const byX = (position: Readonly<{ x: number }>) => position.x
const sorted = world.query(Position, Velocity).sortBy(Position, byX)

sorted.each((position, velocity) => {
  console.log(position.x, velocity.x)
})
```

The selector reads borrowed trait data once per entity per refresh. Treat it as read-only and do not retain it or change the world inside the selector. Every entity must carry the key trait, as with `select`. The view keeps the original query's callback arguments.

Return a number other than `NaN`. Infinities are valid. Invalid keys throw `[SORT_KEY]` when assertions are enabled. Keys sort ascending, so return a negative key for descending order, such as `position => -position.x`. Equal keys keep base-query order after membership changes and the previous sorted order after data-only changes.

The key trait is tracked automatically. Membership changes or possible writes to that trait refresh the order on the next access. An `each` walk that includes the key trait counts as a possible write. Reading `sorted.entities` reuses a clean cached order without calling the selector. If the selector throws, the previous array stays unchanged and the next access retries.

Keep the selector function stable when requesting the view repeatedly. Views are cached by query view, key trait and selector identity. Call `invalidate()` when external state used by the selector changes or after writing directly to stores without change notification.

Use `sort` for a custom entity comparator.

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

Pass the traits read by the comparator in the dependency array. The order refreshes on the next access after membership changes or writes to those traits. Omit the array or pass `[]` to sort on every access.

Active view walks keep their starting order. Re-enter the view after they finish to refresh it. A `for...of` loop keeps its own sequence while the view refreshes on the next access.

`sorted.entities` checks whether the order needs refreshing, then returns the cached array without an extra copy. Read it once before the loop:

```js
const entities = sorted.entities

for (let i = 0, length = entities.length; i < length; i++) {
  draw(entities[i])
}
```

Treat the array as read-only. Finish reading before accessing the view again or changing membership or sort data. Use the view's traversal methods for guarded walks, or `toArray()` for an independent copy.

Call `invalidate()` after changing external sort data or writing directly to stores. The order refreshes on the next access.

```js
sorted.invalidate()
const entities = sorted.entities
```
