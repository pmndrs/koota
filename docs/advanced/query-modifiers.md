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

`Not` also accepts relations and relation pairs. A bare relation excludes entities with any target, while a pair excludes only the entities that hold that pair.

```js
// Entities with no parent at all
const roots = world.query(Not(ChildOf))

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

Traits, relations and relation pairs can be mixed in one `Or`.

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
import { Where } from 'koota'

// Define the predicate once and reuse it
const LowHealth = Where(Health, (health) => health.current < health.max * 0.25)

const unit = world.spawn(Position, Health({ current: 10, max: 100 }))
const warnings = world.query(Position, LowHealth)
warnings.length // 1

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
> - Writes that `each` detects update the matches when the walk finishes, not row by row. A write with `eachRow` or a nested mutation updates nothing until you call `entity.changed(Trait)`.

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

While the world does not hold the trait, the walk visits no entities. A tag has no value, so it adds no argument and works as a switch for the walk.

```js
const IsRunning = trait()

// Walks only while the world holds IsRunning
world.query(Position, Velocity, Global(IsRunning)).each((position, velocity) => {
  position.x += velocity.x
})
```

> [!NOTE]
>
> - `Global` only decides whether a walk runs and what it is handed. The entities are the ones the other parameters match, so `length`, `first`, `onEnter` and `onExit` do not depend on it.
> - The value is the world's own and can be written like any other trait in the walk. A write lands at once and raises one change event for the world trait when the walk ends.
> - `Global` is ignored inside `Not`, `Or` and tracking modifiers, and `eachRow` throws for a selection that has one.

## Read

The `Read` modifier hands `each` values it only reads. The walk does not write them back or check them for changes, which makes walks over observed traits and tuple fields faster.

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

`Read` can wrap a `Global` as well. The world's value is then read once, before the first entity.

```js
world.query(Position, R(Velocity, Global(Time))).each((position, velocity, time) => {
  position.x += velocity.x * time.delta
})
```

> [!NOTE]
>
> - A tuple field arrives as a copy, so a write to its elements is dropped.
> - A trait made from a callback arrives as its stored value, and a change made to that object goes unnoticed.
> - `Read` is faster when the trait is observed by `onChange`, `Changed` or `Where`, and when it has tuple fields. For other traits the walk runs at the same speed.
> - `Read` is ignored inside `Not`, `Or` and tracking modifiers.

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

On their first run, `Added` and `Changed` report every current match. `Removed` starts empty and reports the removals made after its query first ran.

### Added

The `Added` modifier tracks all entities that have added the specified traits or relations since the last time the query was run. A new instance of the modifier must be created for tracking to be unique.

When multiple traits are passed to `Added` it uses logical `AND`. Only entities where **all** specified traits have been added will be returned.

```js
import { createAdded } from 'koota'

const Added = createAdded()

// Track entities that added the Position trait
const newPositions = world.query(Added(Position))

// Track entities that added a ChildOf relation
const newChildren = world.query(Added(ChildOf))

// Track entities where BOTH Position AND Velocity were added
const fullyAdded = world.query(Added(Position, Velocity))

// Track entities where EITHER Position OR Velocity was added
const eitherAdded = world.query(Or(Added(Position), Added(Velocity)))

// After running the query, the Added modifier is reset
```

### Removed

The `Removed` modifier tracks entities that removed the specified traits or relations since the last query and do not hold them now, including [destroyed entities](#destroyed-entities). An entity that adds the trait back before the query runs is not reported. A new instance of the modifier must be created for tracking to be unique.

When multiple traits are passed to `Removed` it uses logical `AND`. Only entities where **all** specified traits have been removed will be returned.

```js
import { createRemoved } from 'koota'

const Removed = createRemoved()

// Track entities that removed the Velocity trait
const stoppedEntities = world.query(Removed(Velocity))

// Track entities that removed a ChildOf relation
const orphaned = world.query(Removed(ChildOf))

// Track entities where BOTH Position AND Velocity were removed
const fullyRemoved = world.query(Removed(Position, Velocity))

// Track entities where EITHER Position OR Velocity was removed
const eitherRemoved = world.query(Or(Removed(Position), Removed(Velocity)))

// After running the query, the Removed modifier is reset
```

For a plain trait, `each` hands the value the entity lost, so you can clean up resources.

```js
world.query(Removed(Mesh)).each((mesh) => {
  // The value the entity had when the trait was removed
  mesh.geometry.dispose()
})
```

> [!NOTE]
>
> - The values stay readable until the walk that reads them ends or the query runs again, and are released then. A result that a callback has walked is empty afterward.
> - Relations, identifiers and machine states hand no value. Use `onRemove`, which runs before the data is gone, to read what they lost.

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
const updatedChildren = world.query(Changed(ChildOf))

// Track entities where BOTH Position AND Velocity have changed
const fullyUpdated = world.query(Changed(Position, Velocity))

// Track entities where EITHER Position OR Velocity has changed
const eitherChanged = world.query(Or(Changed(Position), Changed(Velocity)))

// After running the query, the Changed modifier is reset
```

### Tracking relation pairs

Tracking modifiers accept relation pairs to track one target.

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
> `Changed(ChildOf), ChildOf(parent)` is a different query. It tracks a change to any `ChildOf` pair of an entity and then filters by the entities that have `parent` as a target.

> [!NOTE]
>
> - A pair added and removed again between two runs is reported by neither `Added` nor `Removed`.
> - A query that names an entity as a target ends when that entity is destroyed. `Removed(ChildOf(parent))` first reports, at its next run, the children that lost the pair and outlive the parent.
> - A pair with a relation filter is tracked while its target matches the filter, and a destroyed target no longer matches. Use `onRemove(ChildOf)` to hear of each pair as it goes, with its target.

## Destroyed entities

A destroyed entity counts as having removed every plain trait it held. A `Removed` query of the trait reports it, tested as it was when it died, and `each` hands the value it lost.

```js
const Removed = createRemoved()
const destroyed = world.query(Removed(ServerSync))

world.spawn(ServerSync).destroy()

destroyed.each((serverSync) => {
  // The value the entity held when it was destroyed
  serverSync.disconnect()
})
```

> [!NOTE]
>
> - A destroyed entity is kept only for the `Removed` queries that will report it, and its id is not reused until each of them has read it. With no such query its data is freed at once.
> - The values are read through the `each` arguments. Ordinary `get`, `has`, `targetFor` and `targetsFor` require a live entity, even inside those walks.
> - A destroyed entity is dead for every other purpose. It is in no other query, `world.entities` does not list it, and `isAlive` tells a destroy from a live removal.
> - A destroyed entity is tested without its relations, identifiers and machine states and is not reported for losing one.
