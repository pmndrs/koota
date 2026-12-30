---
title: Query Modifiers
description: Using modifiers with queries
nav: 5
---

Modifiers are used to filter query results enabling powerful patterns. All modifiers can be mixed together.

## Not

The `Not` modifier excludes entities that have specific traits from the query results.

```js
import { Not } from 'koota'

const staticEntities = world.query(Position, Not(Velocity))
```

`Not` also accepts relation pairs. The wildcard `'*'` excludes entities with any target, while a target excludes only the entities that hold that pair.

```js
// Entities with no parent at all
const roots = world.query(Not(ChildOf('*')))

// Everything that is not a child of the player, including entities with another parent
const others = world.query(Position, Not(ChildOf(player)))

// Pairs with a target query work too
const safe = world.query(Position, Not(ChildOf(IsHostile)))
```

## Or

An entity must match every query parameter. Each `Or` requires at least one of its alternatives.

```js
import { Or } from 'koota'

const movingOrVisible = world.query(Or(Velocity, Renderable))

// Active players or bots that are walking or running
const movingActors = world.query(IsActive, Or(IsPlayer, IsBot), Or(IsWalking, IsRunning))
```

An active player who is standing still misses the second group. To accept any of the four traits, put them in one `Or(IsPlayer, IsBot, IsWalking, IsRunning)`.

A nested `Or(A, Or(B, C))` matches any of the three traits, just like `Or(A, B, C)`. An `Added` or `Changed` branch still requires all its inputs. For example, `Or(Changed(Position, Velocity), IsVisible)` matches an entity if it is visible or if both its position and velocity changed.

Traits and relation pairs can be mixed in one `Or`.

```js
// Children of either team, or any boss
const targets = world.query(Or(ChildOf(redTeam), ChildOf(blueTeam), IsBoss))
```

`Not` can be an `Or` branch.

```js
// Bosses or anything without IsHidden
world.query(Or(IsBoss, Not(IsHidden)))

// Bosses or entities with neither trait
world.query(Or(IsBoss, Not(IsHidden, IsDisabled)))
```

> [!NOTE]
> A [tracking modifier](#tracking-modifiers) can share an `Or` with ordinary traits. In `Or(Changed(Position), IsVisible)`, visible entities appear on every read while changes to other entities are reported once.

## Where

The `Where` modifier filters entities by a trait's current value. Matches stay live as values are written.

```js
import { Self, Where } from 'koota'

// Define the predicate once and reuse it
const LowHealth = Where(Health, (health) => health.current < health.max * 0.25)

const unit = world.spawn(Position, Health({ current: 10, max: 100 }))
const warnings = world.query(Position, LowHealth)
warnings.length // 1

// Where filters the matches. Self passes only the matching entities.
world.query(Self, LowHealth).each((entity) => showWarning(entity))

// Writes through set, each or entity.changed update the matches
unit.set(Health, { current: 80 })
warnings.length // 0
```

`Where` works beside other parameters, inside `Or` and inside a relation filter.

```js
// Low health or shielded
const fragile = world.query(Or(LowHealth, IsShielded))

// Children of a parent with low health
const atRisk = world.query(ChildOf(LowHealth))
```

> [!IMPORTANT]
> Define the predicate once, outside the code that queries with it. Each new predicate function registers a new query for the life of the world, so a predicate written inline in a system or a component is not supported. For a one-off test or a threshold that changes, query the trait and filter inside the walk.

> [!NOTE]
>
> - The predicate must be pure. It returns a boolean and reads only the value it is given and fixed inputs.
> - `Where` takes a trait with data, not a tag, relation or identifier.
> - It cannot go inside `Not` or a tracking modifier, so negate the predicate instead.
> - Writes that `each` detects update the matches when the walk finishes, not row by row. A write to a column from `tables()` or a nested mutation updates nothing until you call `entity.changed(Trait)`.

## Global

The `Global` modifier requires a [world trait](../world/introduction.md#world-traits) and hands `each` its value as one more argument, in query order.

```js
import { Global } from 'koota'

const Time = trait({ delta: 0 })
world.add(Time)

world.query(Position, Velocity, Global(Time)).each((position, velocity, time) => {
  position.x += velocity.x * time.delta
})
```

While the world does not hold the trait, the walk visits nothing. A tag has no value, so it adds no argument and works as a switch for the walk.

```js
const IsRunning = trait()

// Walks only while the world holds IsRunning
world.query(Position, Velocity, Global(IsRunning)).each((position, velocity) => {
  position.x += velocity.x
})
```

Wrap it in `Not` to walk only while the world lacks the trait.

```js
const IsPaused = trait()

world.query(Position, Velocity, Not(Global(IsPaused))).each((position, velocity) => {
  position.x += velocity.x
})
```

`Global` takes several traits. The world must hold all of them, and `Global(A, B)` means the same as `Global(A), Global(B)`. `Not(Global(A, B))` requires that it holds neither.

### Only the world

`each` visits the entities the other terms name. When every term is a `Global`, the query names only the world and `each` visits it once, however many entities there are.

```js
const Time = trait({ delta: 0, elapsed: 0 })
const Dream = trait({ wake: 0 })

world.query(Global(Time)).each((time) => {
  time.elapsed += time.delta
})

// Runs once, and only while the world holds IsRunning
world.query(Global(IsRunning, Dream), R(Global(Time))).each((dream, time) => {
  dream.wake += time.delta
})
```

Such a query holds no entities, so its `length` is 0 and `tables` returns none. Any other term names entities again. Add `Self` to visit every entity with the world's value.

```js
world.query(R(Global(Time)), Self).each((time, entity) => {})
```

> [!NOTE]
>
> - Next to other parameters, `Global` only decides whether a walk runs and what it is handed. The entities are the ones the other parameters match, so `length`, `first`, `onEnter` and `onExit` do not depend on it.
> - In `each`, a bare `Global` gives you the world's own value, which you can write like any other trait in the walk. A write lands at once and raises one change event for the world trait when the walk ends.
> - `tables` accepts `R(Global(T))` and throws for a bare `Global(T)`. A world tag wrapped in `R(Global(T))` still acts as a switch.
> - `Or`, `Added`, `Changed` and `Removed` test entities, so `Global` and `Not(Global(T))` inside them throw in development. Pass them to the query as their own terms.

## Read

The `Read` modifier hands `each` values it only reads. The walk does not check them for changes, which makes walks over observed traits faster.

```js
import { Read, R } from 'koota'

world.query(Position, Read(Velocity)).each((position, velocity) => {
  position.x += velocity.x
  // ❌ velocity.x = 0 is a type error and throws
})

// R is a shorthand for Read, and both take several terms
world.query(R(Position, Velocity)).each((position, velocity) => {
  console.log(position.x, velocity.x)
})
```

`Read(Velocity)` matches the same entities as `Velocity`. It only changes how the walk hands the value over.

In `tables`, TypeScript marks `Read` columns as read-only. The arrays themselves remain mutable at runtime. Writing through a `Read` column can leave sorted views stale. To write a column, select the trait without `Read`.

`Read` can wrap a `Global` as well. `each` and `tables` read the world's value once per call. A nested call reads the world again.

```js
const moving = world.query(Position, R(Velocity, Global(Time)))

moving.each((position, velocity, time) => {
  position.x += velocity.x * time.delta
})

// The same selection as columns, one entry per table
for (const { table, globals } of moving.tables()) {
  const [position, velocity] = table.columns
  const [time] = globals
  for (let row = 0; row < table.count; row++) position.x[row] += velocity.x[row] * time.delta
}
```

> [!NOTE]
>
> - A tuple field arrives as a tuple cursor without setters, `set` or `write`.
> - A trait made from a callback arrives as its stored value, and a change made to that object goes unnoticed.
> - `Read` is faster when the trait is observed by `onChange`, `Changed` or `Where`. For other traits the walk runs at the same speed.
> - `Read` is ignored inside `Not`, `Or` and tracking modifiers.

## Row and Archetype

The `Row` term hands `each` and `get` an entity's row in its table, as a number. The `Archetype` term gives the same handle as the `archetype` field in [`tables()`](../query/introduction.md#whole-tables) for those rows.

```js
import { Row, Self, Archetype } from 'koota'

world.query(Position, Archetype, Row, Self).each((position, archetype, row, entity) => {
  archetype.entities[row] === entity // true
})
```

Where one table holds every entity of a query, the row alone finds an entity in data you keep by row.

```js
// Every tile has the same traits, so they share one table
const tileRows = world.query(Tile).select(Row)

heights[tileRows.get(tile)] = 4
```

A query can match several tables, and a row then means something only with its table. Fill a buffer from `tables()` and keep where each table starts in it. Then walk only some of the entities and find their place in the buffer.

```js
const IsActive = trait().setStorage('sparse')
const bodies = world.query(Position, Mass)
const starts = []

// The offset counts the rows of earlier tables, so the tables pack back to back
for (const { table, archetype, offset } of bodies.tables()) {
  const [, mass] = table.columns
  starts[archetype.id] = offset
  for (let row = 0; row < table.count; row++) masses[offset + row] = mass.value[row]
}

world.query(IsActive, Position, Mass, Archetype, Row).each((position, mass, archetype, row) => {
  position.x += forces[starts[archetype.id] + row] / mass.value
})
```

`get` hands over the row or the archetype of one entity, alone or beside its traits.

```js
const row = bodies.select(Row).get(entity)
const [position, archetype, at] = bodies.select(Position, Archetype, Row).get(entity)
```

> [!NOTE]
>
> - `Row` and `Archetype` only select. The entities are the ones the other parameters match, in any query or ordered relation.
> - A row is unique only within its table. Select `Archetype` beside it in a query that can match more than one.
> - Both are good until entities enter, leave or move, which a walk holds off until it ends.
> - Every projection of the same rows shares its `archetype` handle. The `offset` depends on the query, so keep the offsets of the query that laid out your data.
> - Neither term adds a column. Read `archetype.entities[row]` to find the entity when iterating `tables()`.

## Tracking modifiers

Tracking modifiers report what changed since their query last ran. Each one is created with a function, so that every reader gets its own.

```js
import { createAdded } from 'koota'

const Added = createAdded()

world.spawn(Position)
world.query(Added(Position)).length // 1

// Running the query consumed the change
world.query(Added(Position)).length // 0
```

On their first run, `Added` and `Changed` report every current match. `Removed` starts empty.

### Added

The `Added` modifier tracks all entities that have added the specified traits or relations since the last time the query was run. A new instance of the modifier must be created for tracking to be unique.

When multiple traits are passed to `Added` it uses logical `AND`. Only entities where **all** specified traits have been added will be returned.

```js
import { createAdded } from 'koota'

const Added = createAdded()

// Track entities that added the Position trait
const newPositions = world.query(Added(Position))

// Track entities that added a ChildOf relation
const newChildren = world.query(Added(ChildOf('*')))

// Track entities where BOTH Position AND Velocity were added
const fullyAdded = world.query(Added(Position, Velocity))

// Track entities where EITHER Position OR Velocity was added
const eitherAdded = world.query(Or(Added(Position), Added(Velocity)))

// After running the query, the Added modifier is reset
```

### Changed

`Changed` tracks additions and writes to the specified traits or relation stores. Its first run includes all current matches. Create a separate modifier for each independent reader.

When multiple traits are passed to `Changed` it uses logical `AND`. Only entities where **all** specified traits have changed will be returned.

```js
import { createChanged } from 'koota'

const Changed = createChanged()
const entity = world.spawn(Position)

// First run includes existing Position traits
world.query(Changed(Position))

entity.set(Position, { x: 10 })
// Later runs include additions and writes
const movedEntities = world.query(Changed(Position))

// Track ChildOf additions and data writes
const updatedChildren = world.query(Changed(ChildOf('*')))

// Track entities where BOTH Position AND Velocity have changed
const fullyUpdated = world.query(Changed(Position, Velocity))

// Track entities where EITHER Position OR Velocity has changed
const eitherChanged = world.query(Or(Changed(Position), Changed(Velocity)))

// After running the query, the Changed modifier is reset
```

### Removed

`Removed` tracks the living entities that have lost the specified traits since the last time the query was run and do not hold them now. The value is gone, so it reports the entity and hands the walk nothing. To read the value too, [copy it to another trait](events.md#pulling-with-living-entities). Create a separate modifier for each independent reader.

When multiple traits are passed to `Removed` it uses logical `AND`. Only entities where **all** specified traits have been removed will be returned.

```js
import { createChanged, createRemoved } from 'koota'

const Changed = createChanged()
const Removed = createRemoved()

// Track entities that lost the IsHighlighted tag
const dimmed = world.query(Removed(IsHighlighted))

// Follow a tag in both directions to keep what is drawn in step with it
world.query(Mesh, Self, Or(Changed(IsHighlighted), Removed(IsHighlighted))).each((mesh, entity) => {
  mesh.setHighlighted(entity.has(IsHighlighted))
})

// Track entities where BOTH Position AND Velocity were removed
const stopped = world.query(Removed(Position, Velocity))

// After running the query, the Removed modifier is reset
```

> [!NOTE]
>
> - A destroyed entity reports nothing, even when it lost the trait before it was destroyed. To pull those removals, fill a queue from `onRemove`. See [Pulling with destroyed entities](events.md#pulling-with-destroyed-entities).
> - A `Removed` query starts empty and reports the removals that follow its first run.
> - A trait that was added back before the query ran is not reported.
> - `Removed` takes plain traits. For a relation, an identifier or a machine, use `onRemove`.

### Tracking relation pairs

`Added` and `Changed` accept relation pairs to track one target.

```js
const parent = world.spawn()

// Entities that gained this parent
const newChildren = world.query(Added(ChildOf(parent)))

// Entities whose pair was added or had its data written
const updatedChildren = world.query(Changed(ChildOf(parent)))

// A pair can use a relation filter in place of one target
const newPlayerChildren = world.query(Added(ChildOf(IsPlayer, IsActive)))
```

> [!IMPORTANT]
> `Changed(ChildOf('*')), ChildOf(parent)` is a different query. It tracks a change to any `ChildOf` pair of an entity and then filters by the entities that have `parent` as a target.

> [!NOTE]
>
> - A pair added and removed again between two runs is not reported by `Added`.
> - A pair with a relation filter is tracked while its target matches the filter, and a destroyed target no longer matches.
