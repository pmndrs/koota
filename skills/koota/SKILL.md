---
name: koota
description: Real-time ECS state management for TypeScript and React. Use when the user mentions koota, ECS, entities, traits, queries, or building data-oriented applications.
---

# Koota ECS

Koota manages state using entities with composable traits.

## Glossary

- **Entity** - A unique identifier pointing to data defined by traits. Spawned from a world.
- **Trait** - A reusable data definition. Can be schema-based (SoA), callback-based (AoS), or a tag.
- **Relation** - A directional connection between entities to build graphs.
- **Identifier** - A namespace of scalar keys. An entity has at most one key per namespace. Keys are exclusive per world by default, or shared with `exclusive: false`.
- **World** - The context for all entities and their data (traits).
- **Archetype** - A unique combination of traits that entities share.
- **Query** - Fetches entities matching an archetype. The primary way to batch update state.
- **Action** - A discrete, synchronous data mutation (create, update, destroy). Reusable from any call site.
- **System** - A reactive orchestrator that observes state changes and coordinates work, including async workflows. Runs in the frame loop or event callbacks.

## Design Principles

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
const world = createWorld({ retain: 1024 })
world.add(Time, Config)
```

`retain` is an optional non-negative safe integer, defaulting to 1024. `world.retain` is read-only and preserved by reset. The world keeps its newest `retain` destroyed entities. Overflow evicts the oldest even if a `Removed` reader has not consumed it. Zero disables destroyed-entity retention. Readers consume independent batches within the cap, and late readers can see retained history.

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
const entity = world.spawn(Position)
world.get(entity, Position) // The world does the work
AssetMachine.enter(world, entity, Loaded) // Machines take the world first
```

- Entities are bare ids with no methods, in the types and at runtime. Importing `koota/isolated` removes the methods from the `Entity` type across the whole program.
- Create all worlds from `koota/isolated` or none of them. Never mix the two in one program.
- Each isolated world numbers its entities from zero, so an entity only means something to its own world.

**Identifiers**

Define and export identifier types once, like traits. Each type is an independent namespace with at most one key per entity. Keys are exclusive per world by default. Use `identifier({ exclusive: false })` for shared values such as user-entered names, and `world.lookupAll(I(key))` or `world.query(I(key))` for all matches. Keys are strings by default, or finite numbers with `identifier<number>()`.

```typescript
const Name = identifier()
const WireId = identifier<number>()
const player = world.spawn(Name('kris'), WireId(123), Position)

world.lookup(Name('kris')) // player
world.lookup(WireId(123)) // player
player.targetFor(WireId) // 123
world.query(Name('kris'), WireId(123), Position)

player.add(WireId(456)) // Replaces 123
player.remove(WireId(456)) // Releases the key
```

`Name` is application-defined. Use `targetFor` to read and `add` to replace identifiers. Adding the same term is a no-op. Exclusive identifiers refuse conflicting ownership before mutation, with `[IDENTIFIER_TAKEN]` when assertions are enabled. Removal, destruction and reset release that entity's assignment. Queries and subscriptions follow every current owner.

Use `identifier({ scope: ChildOf })` for names unique within each immediate parent. The scoping
relation must be exclusive and keeps its own policies. Destroying a parent cascades only with
`autoDestroy: 'orphan'`, otherwise children move to the root scope and release any key already
taken there. Resolve paths with `world.lookup(Name('robot'), Name('arm'), Name('motor'))` or start
from a parent entity with `world.lookup(robot, Name('arm'))`. Local-name queries match across
scopes. Reparenting validates all scoped keys before committing, and an omitted parent means root
scope.

Query paths through nested relation filters, for example
`world.query(Name('motor'), ChildOf(Name('arm'), ChildOf(RobotId(101))), Position)`.
Each relation matches an immediate parent. Cached queries and subscriptions follow ancestor
renames and moves. For a root-started name path, restrict its first entity with
`ChildOf(Name('robot'), Not(ChildOf('*')))`. Separate identifier terms in a query always match
keys on the same result entity.

See [identifier contracts and patterns](references/identifiers.md).

**Typing**

Use `TraitRecord` to get the type that `entity.get()` returns

```typescript
type PositionRecord = TraitRecord<typeof Position>
```

**Assertions**

Development builds assert entity lifetime, trait membership for `set` and `changed`, concrete live relation targets in the same world, existing relation pairs before setting, required values on add, and relation index consistency. Missing-trait reads, duplicate adds, absent-trait removals, lifetime probes, and Removed query history remain valid. Setter callbacks must preserve their entity and trait or pair before writeback. Query accessors leave snapshot validity and selected trait membership to the caller. Raw `getStore` and `getPages` writes require the caller to preserve invariants. Assertions default to off when `NODE_ENV` is `'production'`. Consumers can define `__KOOTA_ASSERTS__` as `true` to retain them in production or `false` to remove them through dead code elimination. Keep each assertion condition inside the flagged block so its work is also removed. See [assertion configuration](../../docs/api/asserts.md).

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

A query result is a live view. Regular query views expose a read-only, zero-copy array through `query.entities`. Finish using it before another query run or membership change. Use `at(index)` for random access and `toArray()` for an independent copy. React and Svelte `useQuery` return a plain array sorted by id.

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
