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

## Where

`Where(Trait, predicate)` filters by a data trait’s current value.

```js
const LowHealth = Where(Health, (h) => h.current < h.max * 0.25)
world.query(Position, LowHealth).each((position) => drawWarning(position))
```

Define the predicate once, outside the code that queries with it. Each new predicate function registers a new query that stays registered for the life of the world, and every write to the trait checks all of them, so a predicate written inline in a system or a React component is not supported. Koota warns in development when they pile up. For a one-off test or a threshold that changes, query the trait and filter inside the walk.

The predicate must be pure. It returns a boolean for every value and reads only the value it is given and fixed inputs. If it throws on the first read of a query, that read throws and the next one starts over. If it throws during a write, the value is still written and the error is rethrown, but queries on that trait can be left out of step with their `onEnter` and `onExit` events, and `onChange` does not fire for that write.

`Where` takes a trait with data, not a tag, relation or identifier. Use it beside other parameters, including tracking modifiers, or inside `Or`. Inside `Not` or a tracking modifier it is a type error and is ignored at runtime, so negate the predicate instead. `onEnter` and `onExit` fire when membership changes.

## Global

`Global(Trait)` requires a [world trait](world.md#world-traits) and hands `each` its value as one more argument, in query order.

```js
const Time = trait({ delta: 0 })
world.add(Time)

world.query(Position, Velocity, Global(Time)).each((position, velocity, time) => {
  position.x += velocity.x * time.delta
})
```

`Global` decides whether a walk runs and what it is handed. The entities are the ones the other parameters match, and `length`, `first`, `onEnter` and `onExit` do not depend on it. It can be passed to `select` as well.

The value is the world's own, handed over like a trait of the row. A read sees the current value and a write lands at once, so later rows, nested walks and `world.get` see it. A walk that changed the value raises one change event for the world trait when it ends. A trait made from a callback arrives as its stored value.

While the world does not hold the trait, a walk visits no entities. A tag has no value, so it adds no argument and works as a switch for the walk.

```js
const IsRunning = trait()

// Walks only while the world holds IsRunning
world.query(Position, Velocity, Global(IsRunning)).each((position, velocity) => {
  position.x += velocity.x
})
```

Inside `Not`, `Or` or a tracking modifier `Global` is ignored. `eachRow` hands over columns, which a world trait does not have, so it throws for a selection with a `Global`.

A callback that takes the value as an argument runs faster than one that reads a `const` from the scope around it, because the engine can keep the walk's checks out of the loop.

## Read

`Read(Trait)` requires a trait like the bare trait does and hands `each` its value read only. It takes any number of terms and hands them over in the order given, so `Read(A, B)` is the same as `Read(A), Read(B)`.

```js
world.query(Position, Read(Velocity)).each((position, velocity) => {
  position.x += velocity.x
})

world.query(Read(Position, Velocity)).each((position, velocity) => {
  console.log(position.x, velocity.x)
})
```

`Read(Velocity)` and `Velocity` match the same entities and share one query, so `length`, `first`, `onEnter` and `onExit` are the same for both. It can be passed to `select` as well.

`R` is a shorthand for `Read`. Both are the same function.

```js
import { R } from 'koota'

world.query(Position, R(Velocity, Global(Time)))
```

The value is typed `Readonly`. Writing one of its fields throws. A tuple field arrives as a copy, so a write to its elements is dropped. A trait made from a callback arrives as its stored value, and a change made to that object through `Read` goes unnoticed.

A walk does less for a trait it only reads. It writes nothing back, does not compare the value to find changes, raises no change events for it and does not mark it as written, so a sorted view keyed on it keeps its order. This is faster when the trait is observed by `onChange`, `Changed` or `Where`, and when it has tuple fields. For other traits the walk runs at the same speed.

`Read(Global(Trait))` reads the world's value once, before the first entity. Every row is handed that value, including rows visited after the world trait is changed during the walk. The walk still visits nothing while the world does not hold the trait.

```js
world.query(Position, Velocity, Read(Global(Time))).each((position, velocity, time) => {
  position.x += velocity.x * time.delta
})
```

Inside `Not`, `Or` or a tracking modifier `Read` is ignored.

## Tracking modifiers

Tracking modifiers report changes since their query last ran. `Added` and `Changed` start with current matches. `Removed` starts with retained removals, including [destroyed entities](#destroyed-entities) that have not been evicted.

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

The `Removed` modifier tracks entities that removed the specified traits or relations since the last query, including [destroyed entities](#destroyed-entities). Read retained values through `each` arguments or `getPages` stores until the trait is added back or the entity is evicted. A custom `remove` accessor may clear retained data, and a trait with table storage retains nothing. Ordinary entity methods require a live entity, and `get` returns `undefined` for a removed trait on a live entity. A new instance of the modifier must be created for tracking to be unique.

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

Tracking modifiers accept relation pairs to track one target. `Added(ChildOf(parent))` reports the entities that gained that pair and `Removed(ChildOf(parent))` those that lost it, including when the entity or the target is destroyed. `Changed(ChildOf(parent))` reports the entities whose pair was added or had its store data written. A pair can use any legal target query, not just a single trait.

```js
const parent = world.spawn()

const newChildren = world.query(Added(ChildOf(parent)))
const lostChildren = world.query(Removed(ChildOf(parent)))
const updatedChildren = world.query(Changed(ChildOf(parent)))
const newPlayerChildren = world.query(Added(ChildOf(IsPlayer, IsActive)))
```

A pair added and removed again between two runs is reported by neither `Added` nor `Removed`. The first run of `Removed` reports the pairs lost before its query existed, from destroyed entities that still hold the pair and from the world's newest `retain` pair removals by live entities. An older removal is no longer reported.

A pair with a target query is tracked while its target matches that query, and a destroyed target no longer matches. A child destroyed along with its parent, or a removal that predates the query, is therefore not reported by `Removed(ChildOf(IsPlayer))` once that parent is gone. Use the concrete target when you need those.

A cached query that names a destroyed target is discarded and built again if it is queried later. Queries with subscribers are kept. A `Removed` query is kept until its target is evicted, so it can still report the pairs lost when the target was destroyed. With `retain: 0` the target is evicted at once and those pairs are not reported.

Passing the base relation and a separate pair is a different query. `Changed(ChildOf), ChildOf(parent)` tracks a change to any `ChildOf` pair of an entity and then filters by the entities that have `parent` as a target.

## Destroyed entities

A destroyed entity keeps its id and data until eviction, and every trait it held when it died counts as removed. `Removed` queries expose retained values through `each`. Ordinary `get`, `has`, `targetFor` and `targetsFor` require a live entity, even inside those loops. Other query terms match the traits and pairs held at destruction. `isAlive` distinguishes a destroy from a live removal.

The world keeps its newest `retain` destroyed entities, 1024 by default and fixed at creation with `createWorld({ retain })`. Each destroy that exceeds the cap evicts the oldest entity, even if a reader has not consumed it. Eviction invalidates its handle, removes it from pending and exposed query batches, releases its stored values and relations, and makes its id reusable. The cap is enforced during destroy, without waiting for another spawn. Slow readers can miss evicted entities.

Readers consume their batches independently within the cap. Running a query exposes its pending batch and the next run replaces it. Reading does not evict world history, so late queries can still seed from the retained entities. Zero disables destroyed-entity retention, while removals from live entities still work. A destroyed entity is dead for every other purpose. It is not alive, it is in no other query, writes to it throw, and `world.entities` does not list it.

The cap bounds the number of retained destroyed entities, not their size in bytes. Allocated storage pages remain available for reuse. Mutations that overflow the cap also invalidate evicted entries in existing query views and caller-owned snapshots.

```js
const destroyed = world.spawn(ServerSync)
const live = world.spawn(ServerSync)
destroyed.destroy()
live.remove(ServerSync)

// Both values are available when the query is registered afterward
const Removed = createRemoved()
world.query(Removed(ServerSync)).each((serverSync) => {
  serverSync.disconnect()
})
```

Queries registered after removal can read retained values until re-addition or eviction. Late readers receive retained destroyed entities in destroy order. For a custom page loop:

```js
const RemovedPosition = createRemoved()
for (const {
  stores: [position],
  indices: [indices],
  entities,
} of world.query(RemovedPosition(Position)).getPages()) {
  for (let i = 0; i < indices.length; i++) {
    const offset = indices[i]
    recordRemoval(entities[i], position.x[offset], position.y[offset])
  }
}
```

Finish page reads before structural mutations that may evict or reuse their rows.

Retained relation pairs still match query filters. Children destroyed with their parent through `autoDestroy` keep that parent for matching. Ordinary relation readers require a live entity. A live entity that drops a pair or whose target dies loses the pair as before.

```js
const RemovedChild = createRemoved()

// Children destroyed while attached to the parent, with it or on their own
world.query(RemovedChild(ChildOf), ChildOf(parent)).forEach((child) => {
  detach(child, parent)
})
```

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
