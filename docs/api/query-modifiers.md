---
title: Query Modifiers
description: Using modifiers with queries
nav: 6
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

By default all query parameters are combined with logical AND. The `Or` modifier enables using logical OR instead.

```js
import { Or } from 'koota'

const movingOrVisible = world.query(Or(Velocity, Renderable))
```

Traits, relations and relation pairs can be mixed in one `Or`.

```js
// Children of either team, or any boss
const targets = world.query(Or(ChildOf(redTeam), ChildOf(blueTeam), IsBoss))
```

`Not` can be an `Or` branch. Multiple inputs to one `Not` must all be absent. Separate `Not` branches match when either absence holds.

```js
world.query(Or(IsBoss, Not(IsHidden))) // Bosses or anything without IsHidden
world.query(Or(Not(IsHidden))) // Equivalent to Not(IsHidden)
world.query(Or(IsBoss, Not(IsHidden, IsDisabled))) // Bosses or entities with neither trait
```

Static and tracking branches can share an `Or`. In `Or(Changed(Position), IsVisible)`, visible entities appear on every read while changes to other entities are consumed once. Tracking modifiers outside `Or` still have to fire for an entity to match.

Tracking modifiers report changes since their query last ran. `Added` and `Changed` start with current matches. `Removed` starts empty and reports removals made after the query first ran.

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

The `Removed` modifier tracks entities that removed the specified traits or relations since the last query and do not hold them now. An entity that adds the trait back before the query runs is not reported. A new instance of the modifier must be created for tracking to be unique.

For a plain trait, `Removed` also reports destroyed entities, tested as they were when they died, and `each` and `getPages` hand the value each entity lost. The values stay readable until the walk that reads them ends, or for pages and lists until the next structural change, and are released then. A destroyed entity's id is not reused until every `Removed` reader of its traits has read it.

For relations, identifiers and machine states, `Removed` reports live entities only and hands no value. Use `onRemove`, which runs before the data is gone, to read what they lost.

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

Tracking modifiers accept relation pairs to track one target. `Added(ChildOf(parent))` reports the entities that gained that pair and `Removed(ChildOf(parent))` those that lost it. `Changed(ChildOf(parent))` reports the entities whose pair was added or had its store data written. A pair can use any legal target query, not just a single trait.

```js
const parent = world.spawn()

const newChildren = world.query(Added(ChildOf(parent)))
const lostChildren = world.query(Removed(ChildOf(parent)))
const updatedChildren = world.query(Changed(ChildOf(parent)))
const newPlayerChildren = world.query(Added(ChildOf(IsPlayer, IsActive)))
```

A pair added and removed again between two runs is reported by neither `Added` nor `Removed`. `Removed` reports the pairs lost after its query first ran.

A pair with a target query is tracked while its target matches that query, and a destroyed target no longer matches.

A query that names an entity as a target ends when that entity is destroyed. It is discarded and built again if it is queried later, and queries with subscribers are kept. Use `Removed(ChildOf)` to find the entities a destroyed target leaves without a pair, or `onRemove(ChildOf)` to hear of each pair as it goes.

Passing the base relation and a separate pair is a different query. `Changed(ChildOf), ChildOf(parent)` tracks a change to any `ChildOf` pair of an entity and then filters by the entities that have `parent` as a target.

## Add, remove and change events

Koota allows you to subscribe to add, remove, and change events for specific traits.

- `onAdd` triggers when `entity.add()` is called after the initial value has been set on the trait.
- `onRemove` triggers when `entity.remove()` is called, but before any data has been removed.
- `onChange` triggers after a trait is added (including spawn), written with `entity.set()` or `entity.upsert()`, or flagged with `entity.changed()`. It also reports writes detected by `.each()`.

Subscriptions only report future events. `Changed` queries also include current matches on their first run.

A `Where` query updates its matches when you call `set` or `entity.changed(Trait)`. Writes that `each` detects update matches when the walk finishes, not row by row. A direct store write or a nested mutation does not update matches until you call `entity.changed(Trait)`.

```js
// Subscribe to Position changes
const unsub = world.onChange(Position, (entity) => {
  console.log(`Entity ${entity} changed position`)
})

// Subscribe to Position additions
const unsub = world.onAdd(Position, (entity) => {
  console.log(`Entity ${entity} added position`)
})

// Subscribe to Position removals
const unsub = world.onRemove(Position, (entity) => {
  console.log(`Entity ${entity} removed position`)
})

// Trigger events
const entity = world.spawn(Position)
entity.set(Position, { x: 10, y: 20 })
entity.remove(Position)
```

When subscribing to relations, callbacks receive `(entity, target)` so you know which relation pair changed. Relation `onChange` events report pair additions and writes to relation store data.

```js
const Likes = relation()

const unsub = world.onAdd(Likes, (entity, target) => {
  console.log(`Entity ${entity} likes ${target}`)
})
```
