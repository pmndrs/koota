# Queries

Complete guide to querying entities in Koota.

## Contents

- [Basic queries](#basic-queries)
- [Query lifecycle](#query-lifecycle) - Entering and exiting matching conditions
- [Iterating entities](#iterating-entities) - Direct and indexed loops
- [Query modifiers](#query-modifiers) - Not, Or, Where, Global, Read
- [Tracking modifiers](#tracking-modifiers) - Added, Removed, Changed
- [Caching queries](#caching-queries) - createQuery for performance
- [Change detection](#change-detection) - automatic with each
- [Query + select](#query--select) - Select subset of traits for updates
- [Ordered views](#ordered-views) - Cached entity ordering
- [Direct store access](#direct-store-access) - eachRow for performance
- [Fast walk callbacks](#fast-walk-callbacks) - Callbacks created once, sums in objects, for...of to break early

## Basic queries

Queries fetch entities that share specific traits (archetypes).

`each` is a zero-copy interface for reading and writing trait data. It passes each trait as its own argument followed by the entity and index. To keep a copy, call `entity.get(Trait)` for a snapshot.

A query result is a cached live view over the query's entities. Use `map((entity, index) => value)` to build a new array in view order, or `toArray()` to copy the entities.

Use `world.query(IsDead).destroyAll()` to destroy the current matches in one batch. It respects defer scopes and runs the usual removal hooks and relation cascades.

Structural changes made inside `each`, `forEach` or `map` are deferred until the walk ends, so every entity is visited with its traits intact. A `for...of` loop defers nothing and its changes apply at once. Wrap it in `world.defer` to defer them. A trait added inside a walk is not present until the walk ends, so pass its value to `add` or use `upsert` instead of following `add` with `set`.

```typescript
// Returns a QueryView, a live borrowed view
const entities = world.query(Position, Velocity)
entities.length
entities.first
// Negative indices count from the end
entities.at(-1)

// Changes in a for of loop apply at once
for (const entity of entities) {
  if (entity.has(IsDead)) entity.destroy()
}

// world.defer holds them until the function returns
world.defer(() => {
  const dense = entities.entities
  for (let i = 0; i < dense.length; i++) if (dense[i].has(IsDead)) dense[i].destroy()
})

// The view changes with the world, copy it to keep it
const kept = entities.toArray()

// Relation filters can target entities that match a query
const playerChildren = world.query(ChildOf(IsPlayer))

// each passes each trait as its own argument, then the entity and index
world.query(Position, Velocity).each((pos, vel) => {
  pos.x += vel.x
  pos.y += vel.y
})

// Reads go through each as well
world.query(Position).each((pos, entity) => {
  // ...
})

// Get first match only
const player = world.queryFirst(IsPlayer, Position)

// Query all entities (excludes system entities)
const allEntities = world.query()
```

## Query lifecycle

Use `world.onEnter` when an entity starts matching and `world.onExit` when it stops matching. Pass a query or an array of query parameters. Both return unsubscribe functions and report future events without replaying existing matches.

```typescript
const moving = createQuery(Position, Velocity)
const stopEnter = world.onEnter(moving, (entity) => startMoving(entity))
const stopExit = world.onExit(moving, (entity) => stopMoving(entity))

world.onEnter([Renderable, Not(Hidden)], (entity) => mount(entity))
world.onExit([Renderable, Not(Hidden)], (entity) => unmount(entity))

stopEnter()
stopExit()
```

Adding `Hidden` makes an entity exit the visibility query, and removing it makes the entity enter. Relations and identifiers use the same lifecycle. A write updates dependent query results before it delivers query callbacks. Inside a walk, hook, callback or `world.defer`, `spawn`, `set` and `changed` apply at once and their query events are delivered when the outermost scope ends, together with the deferred structural changes. A callback that throws does not cancel the events still waiting, and the first error is rethrown after they are delivered. Trait `onAdd` and `onRemove` hooks retain their lifecycle timing. Tracking queries retain their tracking semantics.

## Iterating entities

Use `for...of` to iterate entities directly. For the fastest possible iteration, index `query.entities`, with the same performance as a native array.

```typescript
const query = world.query(Position)

for (const entity of query) {
  draw(entity)
}

const entities = query.entities
for (let i = 0, length = entities.length; i < length; i++) {
  draw(entities[i])
}
```

Treat the backing array as read-only and finish using it before another query run or membership change.

## Query modifiers

Filter queries with logical modifiers.

```typescript
import { Not, Or } from 'koota'

// Has Position but NOT Velocity
world.query(Position, Not(Velocity))

// Has IsPlayer OR IsEnemy
world.query(Or(IsPlayer, IsEnemy))

// Has IsPlayer OR lacks IsHidden
world.query(Or(IsPlayer, Not(IsHidden)))

// Combine modifiers
world.query(Position, Not(Velocity), Or(IsPlayer, IsEnemy))

// Not and Or accept relations and relation pairs
world.query(Not(ChildOf)) // No parent at all
world.query(Position, Not(ChildOf(player))) // Not a child of player
world.query(Or(ChildOf(redTeam), ChildOf(blueTeam), IsBoss))
```

Tracking modifiers accept pairs too. `Added(ChildOf(parent))` tracks that one pair, while `Added(ChildOf), ChildOf(parent)` tracks any `ChildOf` pair and filters by target.

`Or(Not(T))` is equivalent to `Not(T)`. A branch `Not(A, B)` requires both traits to be absent, while separate branches `Or(Not(A), Not(B))` require either absence.

### Where

`Where(Trait, predicate)` filters entities by a data trait’s current value.

```js
const LowHealth = Where(Health, (health) => health.current < health.max * 0.25)

function drawWarnings(world) {
  world.query(Position, LowHealth).each((position) => drawWarning(position))
}
```

Define the predicate once, outside the code that queries with it. Each new predicate function registers a new query that stays registered for the life of the world, and every write to the trait checks all of them, so a predicate written inline in a system or a React component is not supported. Koota warns in development when they pile up. For a one-off test or a threshold that changes, query the trait and filter inside the walk.

The view updates when an entity crosses the threshold.

```js
const unit = world.spawn(Position, Health({ current: 10, max: 100 }))
const warnings = world.query(Position, LowHealth)
warnings.entities.includes(unit) // true

unit.set(Health, { current: 80 })
warnings.entities.includes(unit) // false
```

The predicate must be pure. It returns a boolean for every value and reads only the value it is given and fixed inputs. If it throws on the first read of a query, that read throws and the next one starts over. If it throws during a write, the value is still written and the error is rethrown, but queries on that trait can be left out of step with their `onEnter` and `onExit` events, and `onChange` does not fire for that write.

`Where` takes a trait with data, not a tag, relation or identifier. Use it beside other parameters, including tracking modifiers, or inside `Or`. Inside `Not` or a tracking modifier it is a type error and is ignored at runtime, so negate the predicate instead. `onEnter` and `onExit` fire when membership changes.

### Global

`Global(Trait)` requires a world trait and hands `each` its value as one more argument, in query order.

```typescript
const Time = trait({ delta: 0 })
world.add(Time)

world.query(Position, Velocity, Global(Time)).each((position, velocity, time) => {
  position.x += velocity.x * time.delta
})
```

The value is the world's own and can be written like any other trait in the walk. A write lands at once and raises one change event for the world trait when the walk ends. A trait made from a callback arrives as its stored value.

While the world does not hold the trait, the walk visits no entities. A tag has no value, so it adds no argument and works as a switch for the walk.

```typescript
const IsRunning = trait()

// Walks only while the world holds IsRunning
world.query(Position, Velocity, Global(IsRunning)).each((position, velocity) => {
  position.x += velocity.x
})
```

The entities are still the ones the other parameters match, so `length`, `first` and query hooks do not depend on `Global`. It works in `select`, and is ignored inside `Not`, `Or` and tracking modifiers.

Prefer `Global(Time)` over reading `world.get(Time)` into a `const` that the callback closes over. The callback reads the value as an argument, which keeps the walk fast.

### Read

`Read(Trait)` requires the trait and hands `each` its value read only. The walk writes nothing back and does not check the value for changes. It takes any number of terms, in callback order, and `R` is exported as a shorthand.

```typescript
world.query(Position, Read(Velocity)).each((position, velocity) => {
  position.x += velocity.x
})

// Several terms in one call
// Around Global, the world's value is read once before the first entity
world.query(Position, R(Velocity, Global(Time))).each((position, velocity, time) => {
  position.x += velocity.x * time.delta
})
```

`Read(Velocity)` matches the same entities as `Velocity`. Writing a field of the value throws. Use it for traits a system only reads, most of all traits observed by `onChange`, `Changed` or `Where` and traits with tuple fields, where the walk is faster. It works in `select`, and is ignored inside `Not`, `Or` and tracking modifiers.

## Tracking modifiers

Track structural and data changes. Create a separate modifier for each independent reader. `Added` and `Changed` start with current matches. `Removed` starts with retained removals.

```typescript
import { createAdded, createRemoved, createChanged } from 'koota'

// Create unique instances (typically at module scope)
const Added = createAdded()
const Removed = createRemoved()
const Changed = createChanged()
```

**Added** - Entities that added a trait since last query:

```typescript
const newPositions = world.query(Added(Position))

// Track relation additions
const newChildren = world.query(Added(ChildOf))

// Track one pair
const newChildrenOfParent = world.query(Added(ChildOf(parent)))
```

**Removed** - Entities that removed a trait since the last query, including entities destroyed while holding it. Removed data stays available through `each` arguments so you can clean up resources, until the trait is added back or the entity is evicted. Custom `remove` accessors may clear retained data. Other terms match a destroyed entity on the traits it died with, and `isAlive` distinguishes a destroy from a live removal.

The world defers cleanup of existing data for its newest `retain` destroyed entities, fixed by `createWorld({ retain })` and defaulting to 1024. Each destroy that exceeds the cap evicts the oldest, even if unread. Eviction invalidates the handle, removes pending and exposed query entries, releases stored values and relations, and makes the id reusable. Slow readers can miss evicted entities. Zero cleans up destroyed entities immediately, while live trait removals still work.

Readers consume independent batches within the cap. A run exposes its pending batch and the next run replaces it. Reading does not clean up retained data, so late queries can still seed retained destroys in destroy order. The cap bounds entity count, not bytes, and allocated pages remain available for reuse. Mutations that overflow the cap also invalidate evicted entries in existing views and snapshots.

Ordinary entity reads and writes require liveness, even inside `Removed` callbacks. A live entity's `get` returns `undefined` after the trait is removed. Retained relation pairs still match query filters, including children destroyed with their parent:

```typescript
const stoppedEntities = world.query(Removed(Velocity))

// Track orphaned entities
const orphaned = world.query(Removed(ChildOf))

// Track entities that lost one pair, also when the entity or the target is destroyed
const lostChildren = world.query(Removed(ChildOf(parent)))

// Register after destruction and still read retained data
const entity = world.spawn(ServerSync)
entity.destroy()
const RemovedSync = createRemoved()
world.query(RemovedSync(ServerSync)).each((serverSync) => serverSync.disconnect())
world.query(Removed(ChildOf), ChildOf(parent)).forEach((child) => detach(child, parent))
```

**Changed** - Entities whose traits were added or written since the last query. The first run includes all current matches. `onChange` reports the same additions and writes, but callbacks only observe future events:

```typescript
const ChangedPosition = createChanged()
const moved = world.spawn(Position)

// First run includes existing Position traits
world.query(ChangedPosition(Position))

moved.set(Position, { x: 10 })
// Later runs include additions and writes
const movedEntities = world.query(ChangedPosition(Position))

// Track relation additions and data writes
const updatedChildren = world.query(Changed(ChildOf))
```

**Logical AND (default):**

When multiple traits are passed to a tracking modifier, it uses logical AND. Only entities where **all** specified traits match the condition are returned:

```typescript
// Entities where BOTH Position AND Velocity were added
const fullyAdded = world.query(Added(Position, Velocity))

// Entities where BOTH Position AND Velocity were removed
const fullyRemoved = world.query(Removed(Position, Velocity))

// Entities where BOTH Position AND Velocity have changed
const fullyUpdated = world.query(Changed(Position, Velocity))
```

**Logical OR:**

To track entities where **any** of the specified traits match, wrap individual tracking modifiers in `Or()`:

```typescript
import { Or } from 'koota'

// Entities where EITHER Position OR Velocity was added
const eitherAdded = world.query(Or(Added(Position), Added(Velocity)))

// Entities where EITHER Position OR Velocity was removed
const eitherRemoved = world.query(Or(Removed(Position), Removed(Velocity)))

// Entities where EITHER Position OR Velocity has changed
const eitherChanged = world.query(Or(Changed(Position), Changed(Velocity)))
```

Static and tracking branches can share an `Or`. For `Or(Changed(Position), IsVisible)`, visible entities match every read and changes to other entities are consumed once. Any tracking modifier outside `Or` must still fire for an entity to match.

**Key points:**

- Create instances at module scope, not inside functions
- Tracking resets after each query execution
- Changed tracks trait additions, `set()` calls, `entity.changed()` signals, and changes detected by `each`
- Removed needs no warm up, a reader created after a removal sees it on its first run while the trait stays removed and the entity has not been evicted

## Caching queries

Use `createQuery` to define a reusable query. Each world creates its own instance on first use.

```typescript
import { createQuery } from 'koota'

// Define once at module scope
const movementQuery = createQuery(Position, Velocity)

function updateMovement(world: World) {
  // Fast array-based lookup
  world.query(movementQuery).each((pos, vel) => {
    pos.x += vel.x
    pos.y += vel.y
  })
}
```

**When to use:**

- Systems called every frame
- Queries in tight loops
- Performance-critical code

**When inline is fine:**

- Event handlers
- Startup/cleanup code
- Infrequent operations

## Change detection

`each` automatically detects changes for traits tracked via `onChange`, `Changed` or `Where`.

A `Where` query updates its matches when you call `set` or `entity.changed(Trait)`. Writes that `each` detects update matches when the walk finishes, not row by row. A direct store write or a nested mutation does not update matches until you call `entity.changed(Trait)`.

```typescript
// Default: selective detection (only tracked traits)
world.query(Position, Velocity).each((pos, vel) => {
  pos.x += vel.x
})
```

**Shallow comparison:**

Change detection uses shallow comparison like React. Objects and arrays only detect changes if replaced:

```typescript
// ❌ Mutation not detected (same array reference)
world.query(Inventory).each((inv) => {
  inv.items.push(item)
})

// ✅ New array detected
world.query(Inventory).each((inv) => {
  inv.items = [...inv.items, item]
})

// ✅ Mutate and manually signal
world.query(Inventory).each((inv, entity) => {
  inv.items.push(item)
  entity.changed(Inventory)
})
```

## Query + select

Use `select()` when query filter is wider than traits needed for update.

```typescript
// Query filters by Position + Velocity + Mass
// But only Mass is needed in the update
world
  .query(Position, Velocity, Mass)
  .select(Mass)
  .each((mass) => {
    mass.value += 1
  })
```

## Direct store access

Use `eachRow()` to read or write native trait columns. The callback gets one column per trait in query or `select()` order, then a row that indexes every one of them. Tags and filters contribute no columns.

```ts
const Position = trait({ x: 0 })
const Velocity = trait({ x: 1 })

world.query(Position, Velocity).eachRow((position, velocity, row) => {
  position.x[row] += velocity.x[row] * delta
})
```

No entity is passed and writes don't notify subscribers. Use `.each()` when you need either.

The examples here read `delta` from outside for brevity. See [Fast walk callbacks](#fast-walk-callbacks) for the form that walks fastest.

Every row needs a value in every column, so the query must require each selected trait. A trait under `Or`, `Not` or `Removed` cannot be selected, and neither can a `Global`. Any trait can still filter, so use `select()` to pick the columns.

```ts
// Velocity filters. Position is the only column.
world
  .query(Position, Velocity)
  .select(Position)
  .eachRow((position, row) => {
    position.x[row] = 0
  })
```

A trait made from a callback hands over the list of its records, read as `records[row]`.

A tuple field's components start at the row times the tuple's length. Write them in place.

```ts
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

`eachRow()` promises no order and can visit entities in a different order than `.each()`. Use `sortBy`, `sort` or an ordered relation when order matters.

## Fast walk callbacks

These hold for `each` and `eachRow`.

- **Create the callback once**, outside the system. An inline callback that reads a `const` or `let` from the code around it makes the walk several times slower.
- **Hand `each` frame values as arguments** with [`Global`](#global). `eachRow` takes no `Global`, so keep them in an object the callback reads.
- **Keep running sums in an object field or a typed array.** Adding into a number variable outside the callback allocates at every entity. A plain array does not allocate but is slower than either.
- **In a nested walk, create the inner callback once.** It is otherwise created for every outer row. Keep the outer row's values in an object for it to read.

```ts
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

```ts
let target

for (const entity of world.query(Position, IsEnemy)) {
  if (entity.get(Position).x > 100) {
    target = entity
    break
  }
}
```

Each step costs far more than a step of `each` does. When the match is usually far into the query, a full `each` that records the match in an object is faster.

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
