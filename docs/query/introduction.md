---
title: Query
description: Query API
nav: 4
---

A query describes which entities to match. Use the [query view](#query-views) it returns to work with those entities.

## Defining queries

Pass traits directly to `world.query`. This query matches entities with both `Position` and `Velocity`.

```js
world.query(Position, Velocity)
```

Use [query modifiers](../advanced/query-modifiers.md) such as `Not` and `Or` to refine the match. To reuse a definition across worlds, create it once with `createQuery`.

```js
const movementQuery = createQuery(Position, Velocity)
```

## Query views

`world.query(...)` returns a live `QueryView` over the matching rows of the query's archetypes. An **archetype** groups entities with the same set of table traits. Sparse traits can filter individual rows within each archetype.

The ball and paddle both match `movementQuery`. The paddle's extra `IsActive` tag puts it in a different archetype, so the view reads from both tables. When the paddle loses `Velocity`, it leaves the view automatically.

```js
const moving = world.query(movementQuery)

const ball = world.spawn(Position, Velocity)
const paddle = world.spawn(Position, Velocity, IsActive)

moving.has(ball) // true
moving.has(paddle) // true

paddle.remove(Velocity)
moving.has(paddle) // false
```

Use the view to walk matches one at a time or change them in a batch.

| Operation                                                                      | Example                   |
| ------------------------------------------------------------------------------ | ------------------------- |
| [Walk the matches](#walking-a-query)                                           | `moving.each(move)`       |
| [Add traits to every match](#adding-and-removing-traits-on-query-matches)      | `moving.add(IsActive)`    |
| [Remove traits from every match](#adding-and-removing-traits-on-query-matches) | `moving.remove(IsActive)` |
| [Destroy every match](#destroying-query-matches)                               | `moving.destroyAll()`     |
| [Destroy a number of matches](#destroying-query-matches)                       | `moving.destroy(100)`     |

Read `moving.length` for the count or `moving.first` for the first entity. Use `moving.toArray()` to keep a copy of the current entity handles.

### Walking a query

Use `each` to read or update trait values. Arguments follow the order of the terms in `query` or `select`. Include `Self` where you want the current entity. A table walk that only needs trait values can skip reading the entity handles.

Include `Index` for the zero-based position in this walk. It counts across tables and follows the order of a sorted view or ordered relation. `Row` is the physical row within one table. Use `forEach((entity, index) => ...)` when you only need the entity and its position.

```js
import { Index, Self } from 'koota'

function move(position, velocity) {
  // A cursor reads and writes the entity's row in place
  position.x += velocity.x
  position.y += velocity.y
}

moving.each(move)
const xCoordinates = new Float32Array(moving.length)
moving.select(Index, Position).each((index, position) => {
  xCoordinates[index] = position.x
})

moving.select(Self, Position).each((entity, position) => {
  if (position.y < 0) entity.destroy()
})
```

`Self` and `Index` only affect `each`. They leave query membership, the values returned by `get(entity)` and the columns returned by `tables()` unchanged.

Koota detects writes to observed traits in `each`. A cursor moves on with the walk, so call `entity.get(Position)` to keep a snapshot. Structural changes wait until the outermost walk ends.

Use an [ordered view](#ordered-views) or an [ordered relation](../advanced/relations.md#ordered-relations) when order matters.

#### Whole tables

For a dense walk of data, a loop over the columns is faster. `query.tables()` returns an array in storage order. Each nonempty matching table has one entry, `{ table, archetype, offset, globals }`. The `table` itself has `columns`, `count` and `revision`, just like a [table used as a record](../trait/introduction.md#tables-as-records).

With one selected data trait, `table.columns` holds its columns directly. Several give a tuple of column groups in selection order. A tag contributes no columns, so a selection of only tags has `columns: []`. World values appear separately in the `globals` tuple. Adding a global or a tag keeps the shape of the row data.

```js
const moving = world.query(Position, R(Velocity, Global(Time)))

for (const { table, globals } of moving.tables()) {
  const [position, velocity] = table.columns
  const [{ delta }] = globals
  for (let row = 0; row < table.count; row++) position.x[row] += velocity.x[row] * delta
}
```

> [!NOTE]
> **`each` or `tables()`.** Start with `each`. It works with every query, passes the selected values, detects writes to observed traits and holds structural changes until the walk ends. Reach for `tables()` when you need the columns themselves:
>
> - **A whole column at once**, such as an upload to a GPU buffer or a `fill`.
> - **A tight numeric loop over many entities**, where a loop over arrays is the fastest walk there is.
> - **Rows indexed freely**, such as visiting each pair of entities once.

Tables are handed out as they are stored, with no copy and no scope. That leaves three rules to you:

- **A structural change invalidates them.** A spawn, add, removal or destroy can move rows or replace a typed column, and a write through the old column is then lost. Wrap a loop that makes one in `world.defer`, which holds the change until the loop is done.
- **Use them right away.** The array is reused, so the next `tables()` call on the same selection writes over it, world values included.
- **A query's first call can move rows.** If Koota had made one of its traits sparse, the first `tables()` call brings it back, which moves rows of tables you already hold from other queries. Set the trait's storage to `'table'` to rule that out.

```js
const living = world.query(R(Lifetime))
world.defer(() => {
  for (const { table, archetype } of living.tables()) {
    const { left } = table.columns
    for (let row = 0; row < table.count; row++) {
      if (left[row] <= 0) archetype.entities[row].destroy()
    }
  }
})
```

[`R(Global(Time))`](../advanced/query-modifiers.md#global) reads the world value once per call to `tables`. A missing world trait yields no rows.

Rows start at zero in each table. Process the first `table.count` rows. The entity at row `i` is `archetype.entities[i]`. The `offset` counts the rows in earlier tables of this result. Select [`Archetype` and `Row`](../advanced/query-modifiers.md#row-and-archetype) to get an entity's archetype and row from `each` or `get`.

`archetype.id` identifies the same set of table traits within a world until reset. `table.revision` advances when entities enter, leave, or change rows.

For example, upload [typed columns](../trait/introduction.md#typed-numeric-columns) to a WebGPU buffer without packing a second array.

```js
const Position = trait({ xy: f32([0, 0]) })

for (const { table, offset } of world.query(R(Position)).tables()) {
  // Each position takes eight bytes. The source length counts floats.
  device.queue.writeBuffer(buffer, offset * 8, table.columns.xy, 0, table.count * 2)
}
```

The query must match whole tables and require every selected column. Table tags and `Not` on table traits can filter entire tables.

`tables()` [keeps](../trait/introduction.md#specifying-storage) the query's row traits, including filters, in tables for the life of the query, and brings back any that Koota had made sparse. The call throws if you set one of them to sparse.

Bringing a trait back moves rows. If a walk or hook blocks the move, the call throws and Koota retries once it ends. To rule this out, call `tables()` on the query before them or set the trait's storage to `'table'`. The call also throws for a table that holds an entity being destroyed, as in an `onExit` callback for that entity.

The call can change row order, unlike a walk. A renderer that must not affect the simulation should read with `each`, or use `tables()` only on traits the simulation already keeps in tables.

Use `each` for sparse traits and filters, `Where`, tracking queries or sorted results.

Writes bypass change detection. Use `count` even when an array has spare capacity.

A table is data. To destroy entities, use [`destroy` or `destroyAll`](#destroying-query-matches) on the query.

To pass columns to a helper, type them with `Columns` or `ReadonlyColumns`. A helper that only reads takes `ReadonlyColumns`, which accepts the columns of a plain term and of an `R` term alike.

```ts
import type { Columns, ReadonlyColumns } from 'koota'

const pressure = (gas: ReadonlyColumns<typeof Gas>, row: number) => gas.density[row] * gas.energy[row]

const heat = (gas: Columns<typeof Gas>, row: number) => {
  gas.energy[row] += pressure(gas, row)
}
```

### Select traits on queries for updates

`select` chooses which traits to fetch for `each` and `tables`. This can be useful if your query is wider than the data you want to modify.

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

### Adding and removing traits on query matches

`add()` gives each match the traits it lacks and preserves existing values. `remove()` removes only the traits you name, even when that takes an entity out of the view.

```js
world.query(Position, Not(Sprite)).add(Sprite)
// Enemies that already have Health keep their current value
world.query(IsEnemy).add(Health({ current: 50 }), IsHostile)
world.query(IsBurning).remove(IsBurning)
```

Koota can move whole tables together when the change uses constant defaults and no listeners need individual events. When hooks are present, they run in view order.

### Destroying query matches

`destroyAll()` destroys every matching entity. Removal hooks run as usual, and relation cascades can destroy entities outside the view.

```js
world.query(IsDead).destroyAll()
```

`destroy(count)` destroys up to `count` of them. Which ones is not promised. Koota takes the cheapest, from the end of the query's tables. Pass a non-negative safe integer. Zero does nothing and a count past the matches destroys them all.

```js
// Trim the particles to a limit
const particles = world.query(IsParticle)
if (particles.length > limit) particles.destroy(particles.length - limit)
```

### Deferred batch operations

Inside a callback walk, a hook or `world.defer`, each batch command finds its matches once when it runs. Earlier commands can change which entities match. Structural changes queued by hooks run after the commands already waiting.

```js
world.defer(() => {
  world.spawn(IsEnemy)
  world.query(IsEnemy).add(IsHostile) // Includes the new enemy
  world.query(IsHostile).remove(IsEnemy) // Sees the trait just added
  world.spawn(IsEnemy) // Too late for either command
})
```

## Reading other entities in a query

A query view's `get` finds one entity in the query, such as a relation target or a neighbor met during a walk. It hands over what `each` hands its callback for the selected traits.

```js
const bodies = world.query(Position, Mass)

// One selected trait comes alone, several as a list in selection order
const [position, mass] = bodies.get(entity)
position.x += mass.value

// Select what you need. Read marks a trait you will not write
const positions = bodies.select(Read(Position))

// Targeting is an exclusive relation, so each passes its one target
world.query(Position, Targeting('*')).each((position, target) => {
  position.x += positions.get(target).x
})
```

Use what `get` returns right away. It stays on its entity until the next `get` on the same view or the next `add`, `remove` or `destroy`. Writes are detected as with `set`, and a [tuple](../trait/introduction.md#tuples) field is a tuple cursor as in `each`.

`get` assumes the entity is in the query, so check `bodies.has(entity)` when it may not be.

## Changing the world inside a walk

Structural changes made inside a walk are deferred until the walk ends. Spawns, adds, removals and destroys apply in call order once the outermost scope ends, so each one is visited with its traits intact.

```js
world.query(Health, Self).each((health, entity) => {
  if (health.current <= 0) entity.destroy()

  // The destroy is held until the walk ends
  entity.isAlive() // true
})
```

Data writes with `set` apply immediately to traits the entity already holds. A `spawn` reserves an entity handle that you can use in relations and later commands. The entity joins the world when its spawn command runs. Until then, nested queries omit it and `isAlive()` returns `false`.

> [!NOTE]
> A trait added inside a walk is not present until the walk ends, so pass its value to `add` or use `upsert` instead of following `add` with `set`. Give each deferred `spawn` or `add` its own value object, since the command reads the value when it runs.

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

A [relation](../advanced/relations.md) in a query can hand `each` the targets it finds. They come in query order, alongside trait records. `Self` selects the source entity.

```ts
const ChildOf = relation({ exclusive: true })
const Contains = relation()

world
  .query(Position, ChildOf('*'), Contains('*'), Self)
  .each((position, parent, contents, entity) => {
    // parent is an Entity, contents is a readonly Entity[]
  })

world.query(Position, ChildOf(parent), Self).each((position, child) => {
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

`select` can name a pair the query does not require. As with a trait, nothing checks whether an entity has it. Without the pair, an exclusive relation passes `-1`, which is never an entity, and any other passes an empty array or `undefined`.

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

## Query lifecycle

Entities enter a query when they start matching and exit when they stop matching. Use `world.onEnter` and `world.onExit` with a query or an array of query parameters. Both return unsubscribe functions and report future events without replaying existing matches.

Each `onEnter` listener runs at most once per entity for a single mutation. For example, spawning with both `Position` and `Active` triggers one entry for `[Changed(Position), Active]` in either order. While the entity stays active, each separate write to `Position` triggers another entry.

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

Bulk changes run hooks in sorted order. `tables()` returns tables in storage order. A sort keyed on a column you write through `tables()` refreshes the next time you read it, so finish the writes first.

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
