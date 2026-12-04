---
name: koota
description: Koota is an ECS state library for TypeScript with React and Svelte bindings. Use when code imports `koota`, `koota/react` or `koota/svelte`, or when writing, reviewing or debugging traits, entities, queries, relations, systems or actions built on it.
---

# Koota

Koota's API changed often before 1.0, so code written from memory is often out of date. The docs that match the installed version ship inside the package. Read them before writing more than a few lines.

- `node_modules/koota/README.md` covers the whole API.
- `node_modules/koota/docs/` holds the deeper pages the README links to.
- If Koota is not installed yet, read https://github.com/pmndrs/koota.

## The shape of the API

```ts
import { createActions, createWorld, relation, trait, Global, Not, R, type World } from 'koota'

### Data-oriented

Behavior is separated from data. Data is defined as traits, entities compose traits, and systems mutate data on traits via queries. See [Basic usage](#basic-usage) for a complete example.

### Composable systems

Design systems as small, single-purpose units rather than monolithic functions that do everything in sequence. Each system should handle one concern so that behaviors can be toggled on/off independently.

```typescript
// Good: Composable systems - each can be enabled/disabled independently
function applyVelocity(world: World) {}
function applyGravity(world: World) {}
function applyFriction(world: World) {}
function syncToDOM(world: World) {}

// Bad: Monolithic system - can't disable gravity without disabling everything
function updatePhysicsAndRender(world: World) {
  // velocity, gravity, friction, DOM sync all in one function
}
```

This enables feature flags, debugging (disable one system to isolate issues), and flexible runtime configurations.

### Decouple view from logic

Separate core state and logic (the "core") from the view ("app"):

- Run logic independent of rendering
- Swap views while keeping state (2D ↔ 3D)
- Run logic in a worker or on a server

### Prefer traits + actions over classes

Prefer not to use classes to encapsulate data and behavior. Use traits for data and actions for behavior. Only use classes when required by external libraries (e.g., THREE.js objects) or the user prefers it.

## Directory structure

If the user has a preferred structure, follow it. Otherwise, use this guidance: the directory structure should mirror how the app's data model is organized. Separate core state/logic from the view layer:

- **Core** - Pure TypeScript. Traits, systems, actions, world. No view imports.
- **View** - Reads from world, mutates via actions. Organized by domain/feature.

```
src/
├── core/              # Pure TypeScript, no view imports
│   ├── traits/
│   ├── systems/
│   ├── actions/
│   └── world.ts
└── features/          # View layer, organized by domain
```

Files are organized by role, not by feature slice. Traits and systems are composable and don't map cleanly to features.

For detailed patterns and monorepo structures, see [references/architecture.md](references/architecture.md).

## Trait types

| Type               | Syntax                     | Use when                        | Examples                               |
| ------------------ | -------------------------- | ------------------------------- | -------------------------------------- |
| **SoA (Schema)**   | `trait({ x: 0 })`          | Simple primitive data           | `Position`, `Velocity`, `Health`       |
| **SoA tuple**      | `trait({ p: [0, 0, 0] })`  | Vectors, quats, matrices        | `Transform` with `vec3.create()`       |
| **AoS (Callback)** | `trait(() => new Thing())` | Complex objects/instances       | `Keyboard` (Set), `Velocity` (Vector3) |
| **Required**       | `trait(required<T>())`     | Values given on add, no default | `Ref` (DOM, Object3D)                  |
| **Tag**            | `trait()`                  | No data, just a flag            | `IsPlayer`, `IsEnemy`, `IsDead`        |

`required<T>()` marks a whole trait value or a single schema field (`trait({ object: required<Mesh>(), visible: true })`) that has no default. The trait must then be added with its value, `entity.add(Ref(div))`. Adding it bare is a type error and fails an assertion in development builds. Never use `trait(() => null! as T)`.

## Trait storage

Plain traits start in `'table'` storage. Entities with the same table traits share packed rows, so walks are fast and adding or removing the trait moves the row. `'sparse'` storage keeps records by entity id, so adding or removing moves nothing.

```ts
const IsHovered = trait().setStorage('sparse') // declare on the definition
```

- Declare `'sparse'` for flags that toggle often. Leave other traits undeclared.
- `setStorage` throws once any world has used the trait. A declared storage is final.
- The world may move an undeclared trait to sparse at runtime when its entities gain and lose it often. Declare `'table'` to prevent that.
- Machine states are always sparse and refuse `setStorage`.

## Trait naming conventions

| Type          | Pattern         | Examples                         |
| ------------- | --------------- | -------------------------------- |
| **Tags**      | Start with `Is` | `IsPlayer`, `IsEnemy`, `IsDead`  |
| **Relations** | Prepositional   | `ChildOf`, `HeldBy`, `Contains`  |
| **Trait**     | Noun            | `Position`, `Velocity`, `Health` |

## State machines

Use `machine` to group ordinary traits into mutually exclusive states and declare their transitions. Declare machines before any member is registered in a world, including through queries or subscriptions. Defining a machine alongside its states helps preserve that order. The initial state needs defaults. A member belongs to only one machine.

```typescript
import { machine, trait } from 'koota'

const Pending = trait()
const Loading = trait({ progress: 0 })
const Loaded = trait()
const AssetMachine = machine({
  states: { Pending, Loading, Loaded },
  initial: Pending,
  transitions: {
    Pending: [Loading],
    Loading: [Pending, Loaded],
    Loaded: [Pending],
  },
})
```

Spawn with the machine to enter its initial state. Use `enter` to transition between states and `current` to read the current state.

```typescript
const entity = world.spawn(AssetMachine) // Starts in Pending
AssetMachine.enter(entity, Loading({ progress: 0 })) // Checks the transition
AssetMachine.current(entity) === Loading // true
world.query(Loading) // All assets currently loading
AssetMachine.enter(entity, Loaded) // Transitions to Loaded
entity.add(Pending) // Transitions to Pending
entity.remove(AssetMachine) // Clears this entity's asset loading state
AssetMachine.current(entity) // undefined
```

- `world.spawn(Machine)` enters the initial state. An explicit member overrides a bare machine in the same call.
- `Machine.enter(entity, Loading({ progress }))` checks the transition table. To enable re-entry with a transition table, include the state in its own list, such as `Loading: [Loading, Loaded]`. Re-entry replaces its data with supplied values and defaults.
- `entity.add(member)` checks the transition table, with duplicate adds remaining no-ops. `upsert` writes the current state or checks the table before swapping when absent.
- Illegal transitions throw `[MACHINE_ILLEGAL_TRANSITION]` with assertions enabled and otherwise leave the machine unchanged without firing callbacks.
- `Machine.current(entity)` returns the current member without allocating. `entity.has(Machine)` and `world.query(Machine)` match any state.
- Removing the current state trait throws. Remove the machine itself to leave it. Removing an absent state is a no-op.
- `world.onTransition(Machine, (entity, from, to, previous) => {})` reports each transition, and `world.onTransition(entity, Machine, callback)` only this entity's. `previous` contains the old value. `get` only reads current data.
- Transition listeners must be registered when the transition starts. Unsubscribing before delivery cancels it. Listeners added during callbacks start with later transitions.
- `Added` and `Removed` coalesce changes. `Changed` includes state additions. These queries are not transition event logs.
- Transitions inside `each` apply when the outermost scope ends. Borrowed state values remain valid for the callback and writes land before the transition.
- Transitions and destroys requested by machine callbacks are deferred until the current operation completes, including requests for the same entity.

Keep guards, clocks and effects in systems or actions. See [machine lifecycle and errors](../../docs/api/machines.md).

## Relations

Relations build graphs between entities such as hierarchies, inventories, targeting.

```typescript
import { relation, trait } from 'koota'

const ChildOf = relation({ autoDestroy: 'orphan' }) // Hierarchy
const Contains = relation({ store: { amount: 0 } }) // With data
const Targeting = relation({ exclusive: true }) // One target only

// Build graph
const parent = world.spawn()
const child = world.spawn(ChildOf(parent))
const gold = world.spawn()
const silver = world.spawn()
const inventory = world.spawn(Contains(gold), Contains(silver))

// Query children of parent
const children = world.query(ChildOf(parent))

// Query all entities with any ChildOf relation
const allChildren = world.query(ChildOf('*'))

// Query relation targets
const targets = inventory.targetsFor(Contains)

// Filter by traits on the target entity
const IsRare = trait()
silver.add(IsRare)
// Target filters can use any legal query, not just a single trait
const rareInventories = world.query(Contains(IsRare))

// Get targets from entity
const items = inventory.targetsFor(Contains) // Entity[]
const target = child.targetFor(ChildOf) // Entity | undefined
```

For detailed patterns, traversal, ordered relations, and anti-patterns, see [references/relations.md](references/relations.md).

## Basic usage

```typescript
import { trait, createWorld } from 'koota'

// 1. Define traits
const Position = trait({ x: 0, y: 0 })
const Velocity = trait({ x: 0, y: 0 })
const Mesh = trait(() => new THREE.Mesh())
const Time = trait({ delta: 0 })
const IsPlayer = trait()

// 2. Create world and spawn entities
const world = createWorld()
const player = world.spawn(Position({ x: 100, y: 50 }), Velocity, IsPlayer)

// 3. Query and update
world.query(Position, Velocity).each((pos, vel) => {
  pos.x += vel.x
  pos.y += vel.y
})
```

## Worlds

`createWorld(options?: WorldOptions)` sets policy once. Add singleton traits on the next line:

```typescript
const world = createWorld()
world.add(Time, Config)
```

Structural changes made inside a callback walk such as `each`, a hook or `world.defer(fn)` are deferred. `add`, `remove`, `destroy` and machine `enter` apply in call order when the outermost scope ends, while `spawn`, `set` and `changed` apply at once and their query events wait for the scope to end. Inside the scope, `has` and `isAlive` still report the state the scope started with. Wrap `for...of` and indexed loops in `world.defer`. `world.reset` and `world.destroy` cannot run inside a scope.

`world.destroy()` is final and idempotent. A destroyed world reads as empty, `spawn`, `reset` and adding a world trait throw, and `world.destroy(entity)` and `world.remove(entity, Trait)` do nothing, as do `entity.destroy()` and `entity.remove(Trait)`, so cleanup that runs after the world is gone is safe. Use `world.reset()` to empty a world and keep it.

Pass `whenSettled(() => readState())` from `koota` to a world or entity subscription to read state after pending structural changes finish. Reuse the same wrapper on several subscriptions to coalesce their notifications per world. Its callback receives no arguments and runs synchronously. Unsubscribing withdraws that subscription's queued notification.

Commands appended by hooks form the next drain wave. Settled callbacks wait until all commands finish. A hook chain takes one wave per link. If the drain exceeds 100000 command waves or 100 rounds of settled callbacks, the world clears pending work and throws. Already-applied changes remain committed. Ordinary command errors allow remaining work to finish before the first error is rethrown.

Ordered view edits apply in call order inside a scope, with `remove` reporting membership at call time even when its queued removal follows a pending addition.

## Entities

Entities are unique identifiers that compose traits. Spawned from a world.

```typescript
// Spawn
const entity = world.spawn(Position, Velocity)

// Read/write traits
entity.get(Position) // Read trait data
entity.get(Position, out) // Read into a record you own, such as Position.record(), without allocating
entity.set(Position, { x: 10 }) // Write
entity.upsert(Position, { x: 10 }) // Write if present, add with the value if absent
entity.add(IsPlayer) // Add trait
entity.remove(Velocity) // Remove trait
entity.has(Position) // Check if has trait

// Destroy
entity.destroy()
```

**Entity IDs**

An entity is internally a 32-bit number packed with generation (8 bits) and entity ID (24 bits). Safe to store directly for persistence or networking.

```typescript
entity.id() // Just the entity ID (reused after destroy)
entity // Full packed number (unique forever)
```

**World-first calls**

Entity methods have a world form that takes the entity first: `world.get(entity, Position)`, `world.set(entity, Position, value)`, `world.add(entity, Trait)`, `world.remove(entity, Trait)`, `world.has(entity, Trait)`, `world.upsert(entity, Trait, value)`, `world.changed(entity, Trait)`, `world.targetFor(entity, Relation)`, `world.targetsFor(entity, Relation)` and `world.destroy(entity)`. `world.has(entity)` with the entity alone checks that it is alive. Hooks take the entity first to listen to one entity, as in `world.onChange(entity, Position, callback)`. Both forms do the same work. Default to entity methods and use the world form where the world is already at hand.

**Isolated worlds**

Entity methods live on `Number.prototype` and worlds share a table that holds each world until `world.destroy()`. Only when the code cannot touch globals, such as a library inside a host app, or a world must be garbage collected by dropping it, create worlds from `koota/isolated`:

```typescript
import { trait } from 'koota'
import { createWorld } from 'koota/isolated'

const world = createWorld()
world.add(Time) // A world trait, one value for the whole world

const player = world.spawn(Position({ x: 10 }), Velocity, IsPlayer)
const pet = world.spawn(Position, ChildOf(player))

player.get(Position) // { x: 10, y: 0 }, a snapshot
player.set(Position, { x: 20 }) // Partial write, raises a change event
player.add(Velocity({ x: 1 }))
player.remove(Velocity)
player.has(IsPlayer)
pet.targetFor(ChildOf) // player
world.query(ChildOf(player)) // Every child of player

// A system is a function of the world
// each passes one record per data trait in query order, then the entity
// R marks the terms the walk only reads, which leaves Position as the one it writes
export function updateMovement(world: World) {
  world.query(Position, R(Velocity, Global(Time)), Not(IsFrozen)).each((position, velocity, time) => {
    position.x += velocity.x * time.delta
  })
}

// Actions are commands on the world, either mutations or structural changes
export const actions = createActions((world) => ({
  spawnPlayer: () => world.spawn(Position, Velocity, IsPlayer),
}))
actions(world).spawnPlayer()
```

## Gotchas

**Walks**

- The records `each` passes are borrowed and only valid inside the callback. Call `entity.get(Trait)` for a snapshot to keep.
- Wrap every term a walk only reads in `R(...)`, short for `Read(...)`, and leave bare only the traits the callback writes. The walk skips the write back and the change check for a read term, which makes it faster, and assigning to one throws.
- Tags, `Not`, `Where` and a pair with a known target such as `ChildOf(parent)` pass no argument to `each`.
- `add`, `remove` and `destroy` inside `each` apply when the walk ends. Until then `has` reports the old state, so `add` followed by `set` throws. Give the value on add, `entity.add(Velocity({ x: 1 }))`, or use `upsert`.
- A `for...of` loop defers nothing. Wrap it in `world.defer` when it changes structure.
- Use `sortBy`, `sort` or an ordered relation when order matters. A sorted walk keeps its starting order. `sorted.has(entity)` checks current membership in the base query.
- Column writes in `sorted.eachRow` update traits in place without emitting change events.
- In a system that runs every frame, pass frame values to the `each` callback with `Global(Trait)`. A callback that reads a `const` from outside it walks several times slower.
- In a nested `eachRow` walk, define the inner callback once and pass it the outer row values through a reusable object. The [N-body gravity system](../../examples/n-body/src/bodies/systems.ts) shows the pattern.

**Reading and writing**

- `set` and `changed` throw in development when the entity lacks the trait.
- Every call on a destroyed entity throws in development except `isAlive()`. Check it in code that can outlive the entity, such as ref cleanups, timers and promises.
- A removed trait's value is gone once the removal completes. Read it in `world.onRemove(Trait, callback)`, which runs for `remove` and `destroy` before anything is removed, so the hook can read every trait that is leaving.
- An entity id is reused as soon as its entity is destroyed, so do not key outside data by `entity.id()`.
- `get` returns `undefined` for a missing trait and for a tag. Check a tag with `has`.
- `get` on a schema trait returns a copy, so writing to it changes nothing. Write with `set`.
- `get` on a factory trait returns the stored object. Mutating it raises no change event, so call `entity.changed(Trait)` afterwards.
- For the fastest low-level per-entity reads and writes, create `const positions = access(Position)` once at module level and call `positions.read(world, entity)`, `positions.readInto(world, entity, out)` or `positions.write(world, entity, value)`. It assumes the entity holds the trait: development builds throw `[TRAIT_PRESENT]` and production builds skip the check, so call `positions.has(world, entity)` first when it may be missing.
- A schema field cannot hold an object or array literal. Use a factory, `trait({ items: () => [] })`. An array of numbers such as `[0, 0, 0]` is a fixed length tuple.
- For a value with no sensible default, use `trait(required<T>())` and add it with its value. Never `trait(() => null! as T)`.
- `world.destroy()` is final. `world.reset()` returns a world to how it was created and keeps the reference. It drops world traits and every hook, so run setup again. The React and Svelte hooks keep following the world, but an `on*` subscription made in an effect is dropped.

**Queries**

- Each `Or` must match. `world.query(Active, Or(A, B), Or(C, D))` requires `Active && (A || B) && (C || D)`. Inside an `Or`, `Added(A, B)` and `Changed(A, B)` still require both inputs.
- Define a `Where` predicate once at module scope. An inline predicate registers a new query on every call.
- Create tracking modifiers once per reader at module scope, `const Changed = createChanged()`. A read consumes the changes, and the first read of `Added` or `Changed` returns every current match.
- Match any target with `ChildOf('*')`, or use `ChildOf(Position)` to match children whose parent has Position. A bare `world.query(ChildOf)` throws.

**Relations**

- The source owns the pair, `child.add(ChildOf(parent))`. Do not store a parent entity or an array of children in a trait.
- A hierarchy needs `autoDestroy: 'orphan'` or children outlive their parent. A single target needs `exclusive: true` or a second `add` keeps both.

## Conventions

The project's own conventions come first. Without any, use these.

- **Names.** Tags start with `Is` (`IsPlayer`), relations read as prepositions (`ChildOf`, `HeldBy`) and data traits are nouns (`Position`). An access takes the lowercase plural of its trait (`positions`).
- **Systems.** A system takes `world: World` and does one job. Run systems from a frame loop or an event handler.
- **Actions and systems.** An action is a command on the world, either a mutation or a structural change, and can be called from anywhere. "When X happens, do Y" is a system.
- **Entities over arrays.** Model a collection as many entities joined by a relation, not one entity holding an array.
- **Traits over classes.** Put data in traits and behavior in systems and actions. Keep a class only where another library needs one.

## React and Svelte

The bindings live in `koota/react` and `koota/svelte` and share their names, such as `useQuery`, `useTrait` and `useActions`. Before writing view code, read the reference for the project's framework. Each has the rules for the bindings and how an app is put together (frame loop, renderers, syncing entities to the DOM or Three.js, input).

Development builds assert entity lifetime, trait membership for `set` and `changed`, concrete live relation targets in the same world, existing relation pairs before setting, required values on add, and relation index consistency. Missing-trait reads, duplicate adds, absent-trait removals, lifetime probes, and Removed query history remain valid. Setter callbacks must preserve their entity and trait or pair before writeback. Query accessors leave snapshot validity and selected trait membership to the caller. Raw `getStore` and `eachRow` writes require the caller to preserve invariants. Assertions default to off when `NODE_ENV` is `'production'`. Consumers can define `__KOOTA_ASSERTS__` as `true` to retain them in production or `false` to remove them through dead code elimination. Keep each assertion condition inside the flagged block so its work is also removed. See [assertion configuration](../../docs/api/asserts.md).

Development builds also warn about valid but slow patterns, such as a tuple that mixes numbers with other values. Warnings use their own flag, `__KOOTA_WARNINGS__`, with the same `NODE_ENV` default. See [warning configuration](../../docs/api/warnings.md).

## Queries

Queries fetch entities matching an archetype and are the primary way to batch update state.

```typescript
// Query and update
world.query(Position, Velocity).each((pos, vel) => {
  pos.x += vel.x
  pos.y += vel.y
})

// Reads go through each as well
const data: Array<{ x: number; y: number }> = []
world.query(Position, Velocity).each((pos, vel) => {
  data.push({ x: pos.x, y: pos.y })
})

// Get first match
const player = world.queryFirst(IsPlayer, Position)

// Filter with modifiers
world.query(Position, Not(Velocity)) // Has Position but not Velocity
world.query(Or(IsPlayer, IsEnemy)) // Has either trait
const LowHealth = Where(Health, (health) => health.current < health.max * 0.25)
world.query(Position, LowHealth)

// Read a world trait in the walk
world.query(Position, Velocity, Global(Time)).each((position, velocity, time) => {
  position.x += velocity.x * time.delta
})

// Mark the terms the walk only reads, R is a shorthand for Read
world.query(Position, R(Velocity, Global(Time))).each((position, velocity, time) => {
  position.x += velocity.x * time.delta
})
```

Define the `Where` predicate once and reuse it. A predicate written inline registers a new query on every call and is not supported.

Prefer `each` over `for...of` + `entity.get()` for data-bearing queries. The entity follows the trait arguments.

A query result is a live view that promises no order. It hands out no array of its own, so call `toArray()` for a copy to index, and sort the query or use an ordered relation when order matters. React and Svelte `useQuery` return a plain array sorted by id.

`each` is zero-copy, the values it passes are only valid during the callback. Call `entity.get(Trait)` for a snapshot.

A thrown error aborts `each` without rollback or guaranteed delivery of pending change notifications.

Structural changes inside callback walks such as `each` and `forEach` are deferred until the outermost walk ends, so every row is visited with its entity, traits and relation targets intact. A `for...of` loop defers nothing. Its changes apply at once while it keeps its starting sequence, so wrap it in `world.defer` to defer them. Hooks such as `onRemove` defer the structural changes they make until the operation that reached them completes.

**Note:** `each` passes data-bearing traits (SoA/AoS) and targets discovered by `R('*')` or `R(query)`. Exclusive relations pass an `Entity`, otherwise a read-only target array. `Global(Trait)` passes the world's own value of a trait, writable like the others, and the walk visits nothing while the world lacks it. `Read(Trait)` passes the value read only, and the walk neither writes it back nor checks it for changes. Tags, a `Global` tag, `Not()`, `Where()`, concrete `R(entity)` pairs, and relation pairs inside modifiers contribute no arguments:

```typescript
world.query(IsPlayer, Position, Velocity).each((pos, vel) => {
  // Two trait arguments, IsPlayer (tag) excluded
})
```

Use `query.sortBy(Position, byX)` to sort by a numeric trait key other than `NaN`. The selector reads borrowed data once per entity per refresh and must not mutate or retain it or change the world. Every entity must carry the key trait. Keys sort ascending, so return a negative key for descending order. The key trait is tracked automatically, and `each` walks that include it count as possible writes. Read `sorted.entities` to reuse a clean cached order. Keep the selector function stable to reuse the view, and call `invalidate()` after changing external selector state.

```typescript
const byX = (position: Readonly<{ x: number }>) => position.x
const sorted = world.query(Position).sortBy(Position, byX)
```

Use `query.sort(compare, [Position])` for a custom entity comparator. The dependency array lists the traits read by the comparator. Omit it or pass `[]` to sort on every access.

`sorted.entities` exposes the cached ordered array without an extra copy. Access checks whether the order needs refreshing. Read it once per loop and finish before another view access or changes to membership or sort data.

Observe query lifecycle with `world.onEnter(query, callback)` and `world.onExit(query, callback)`. Pass a query or an array of query parameters. Both return an unsubscribe function and report future events without replaying existing matches. Entry starts matching and exit stops matching, so adding a trait can cause an exit through `Not`. This applies to ordinary traits, relations and identifiers.

For query lifecycle, tracking changes, caching queries, and advanced patterns, see [references/queries.md](references/queries.md).

## React integration

**Imports:** Core types (`World`, `Entity`) from `'koota'`. React hooks from `'koota/react'`.

**Change detection:** `entity.set()` and `world.set()` trigger change events that cause hooks like `useTrait` to rerender. For AoS traits where you mutate objects directly, manually signal with `entity.changed(Trait)`.

`useMachine(entity, Machine)` observes the current state of a machine and rerenders on transitions. See the [React API documentation](../../docs/react/api.md#usemachine) for a component example.

For React hooks and actions, see [references/react-hooks.md](references/react-hooks.md).

For component patterns (App, Startup, Renderer, view sync, input), see [references/react-patterns.md](references/react-patterns.md).

For the public integration API, see the [React API documentation](../../docs/react/api.md).

## Svelte integration

**Imports:** Core types (`World`, `Entity`) from `'koota'`. Svelte bindings from `'koota/svelte'`.

Svelte bindings return objects with a reactive `current` property. Call `provideWorld(world)` during component initialization before using bindings in that component or its descendants. Target arguments are getters; pass trait, tag, and relation constants directly, but wrap relation pairs in a getter when their target is reactive.

For an ordered relation trait, `useTrait(() => parent, OrderedChildren).current` is a frozen `readonly Entity[]` in relation order. It keeps the same array while the sequence is unchanged. Add, remove, or reorder children through `parent.get(OrderedChildren)`.

`useMachine(() => entity, Machine)` exposes the current member as `state.current`. It updates on transitions, including self-transitions, removal and destruction. It accepts entity or world getters, including nullish targets, and a direct machine or getter. Use `useTrait` for data-only writes within a state.

```svelte
<script lang="ts">
  import { createWorld, trait } from 'koota'
  import { provideWorld, useQuery, useTrait } from 'koota/svelte'

  const Position = trait({ x: 0, y: 0 })
  const world = createWorld()
  provideWorld(world)
  const entities = useQuery(Position)
  const position = useTrait(() => entities.current[0], Position)
</script>
```

For the public integration API, see the [Svelte API documentation](../../docs/svelte/api.md).

## Runtime

Systems query the world and update entities. Run them via frameloop (continuous) or event handlers (discrete).

For systems, frameloop, event-driven patterns, and time management, see [references/runtime.md](references/runtime.md).
