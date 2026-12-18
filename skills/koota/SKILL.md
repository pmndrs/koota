---
name: koota
description: Koota is an ECS state library for TypeScript with React and Svelte bindings. Use when code imports `koota`, `koota/react`, `koota/svelte`, `koota/vite` or `koota/devtools`, or when writing, reviewing or debugging traits, entities, queries, relations, systems or actions built on it.
---

# Koota

For version-specific API details, check the installed package's `node_modules/koota/README.md` and follow its links to the bundled docs. If Koota is not installed yet, see https://github.com/pmndrs/koota.

## The shape of the API

```ts
import { createActions, createWorld, relation, system, trait, Global, Not, R } from 'koota'

// A trait is data: a schema of primitives, a factory for an object, or a tag
const Position = trait({ x: 0, y: 0 })
const Velocity = trait({ x: 0, y: 0 })
const Mesh = trait(() => new THREE.Mesh())
const Time = trait({ delta: 0 })
const IsPlayer = trait()
const IsFrozen = trait()
const ChildOf = relation({ autoDestroy: 'orphan' })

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

// This movement system updates positions using velocity and elapsed time
// each passes one record per data trait in query order
// R marks the terms the walk only reads, which leaves Position as the one it writes
export const updateMovement = system((world) => {
  world.query(Position, R(Velocity, Global(Time)), Not(IsFrozen)).each((position, velocity, time) => {
    position.x += velocity.x * time.delta
  })
})
updateMovement(world)

// Actions are commands on the world, either mutations or structural changes
export const actions = createActions((world) => ({
  spawnPlayer: () => world.spawn(Position, Velocity, IsPlayer),
}))
actions(world).spawnPlayer()
```

## Gotchas

**Walks**

- The trait cursors passed to `each` are valid only inside the callback. Call `entity.get(Trait)` for a snapshot to keep.
- A tuple field of a cursor is a tuple cursor, not an array: `position.$0`, `position.at(i)`, `position.set(i, value)`, `position.read(out)`, `position.write(array)`. `position[0]` does not work.
- Wrap every term a walk only reads in `R(...)`, short for `Read(...)`, and leave bare only the traits the callback writes. The walk skips the change check for a read term, which makes it faster for observed traits, and assigning to one throws.
- Import `Self` from `koota` to pass the current entity at its position in `query` or `select`, as in `world.query(Position, Self).each((position, entity) => ...)`. A filter such as `world.query(Self, Where(Health, isLow))` passes only matching entities. `Self` and `Index` leave `get` and `tables` unchanged.
- Select `Index` for the zero-based position in this walk, including on sorted views and ordered relations. For example, `children.select(Position, Index).each((position, index) => ...)`. It counts across tables. `Row` is the physical row in one table. Every view supports `forEach((entity, index) => ...)`.
- Tags, `Not`, `Where` and a pair with a known target such as `ChildOf(parent)` pass no argument to `each`.
- In callback walks, hooks and `world.defer`, structural changes apply in call order when the outermost scope ends. `set` needs an existing trait, so pass initial values to `spawn` or `add`, or use `upsert`.
- A deferred `spawn` returns a handle you can use in relations and queued commands. Until it runs, `isAlive()` returns false and queries omit the entity.
- A deferred `spawn` or `add` takes its exclusive identifier keys at the call, so `world.lookup(Name('camera')) ?? world.spawn(Name('camera'))` makes one entity when repeated in a scope.
- A `for...of` loop defers nothing. Wrap it in `world.defer` when it changes structure.
- Use `sortBy`, `sort` or an ordered relation when order matters. A sorted walk keeps its starting order. `sorted.has(entity)` checks current membership in the base query.
- Use `each` by default. It works with every query, detects writes to observed traits and holds structural changes until the walk ends.
- Use `query.tables()` when you need the columns themselves for a GPU upload, a `fill`, a tight numeric loop or direct row indexing. It requires whole tables, so it excludes traits declared sparse, `Where` and tracking modifiers. It ignores a sorted order, and its writes skip change detection.
- Use `R(Global(Time))` with `each` or `tables` for one world value per call. A missing world trait skips the walk, and `Not(Global(IsPaused))` skips it while the world holds one. A world tag adds no argument. Only `each` accepts writable globals.
- To work on world traits alone, pass only globals: `world.query(Global(Dream), R(Global(Time))).each((dream, time) => {})` runs once and holds no entities. `Global(A, B)` takes several traits.
- Loop over `query.tables()` as `{ table, archetype, offset, globals }`. Read `table.columns` directly for one data trait or destructure it in selection order for several. Tags add no columns. Read `R(Global(Time))` from `globals[0]` when Time is the first world value. Use rows below `table.count`. Row `i` belongs to `archetype.entities[i]`. `offset` counts the rows of earlier tables. Query results are reused and structural changes can invalidate them. Use them right away and wrap a loop that spawns, adds, removes or destroys in `world.defer`.
- `tables()` keeps row traits and filters in tables for the life of the query. Declared sparse traits throw. A query's first call can move rows in its world, so call it before taking columns you need to keep. If a walk or hook blocks the move, the call throws and Koota retries once it ends. A sort keyed on a written column refreshes on its next read.
- A `Table<C>` has `columns`, `count` and `revision`. A helper taking `Table<Columns<typeof Cell>>` accepts the `table` from a query selecting Cell and a table owned by an entity with the same schema. Only `ResizableTable<C>` adds `resize(count)`. Change entity membership through the world or query.
- Select `Archetype` and `Row` to locate an entity in its table with `each` or `get`, as in `bodies.select(Archetype, Row).get(entity)`. A row is unique within its archetype. To index a buffer filled from `tables()`, save `starts[archetype.id] = offset` and read `starts[archetype.id] + row`.
- Type a helper that takes a trait's columns with `Columns<typeof Gas>`, or `ReadonlyColumns<typeof Gas>` when it only reads. The readonly type accepts columns from plain and `R` terms.
- For unique pairs, walk a list of tables twice, starting the inner walk at the outer table. Within the same table, start the second row at `i + 1`. The list can mix tables from a query with tables owned by entities when the columns match.

**Systems**

- A system is a unit of work that reads or updates the world. The app decides when systems run and in what order.
- Wrap a function once at module scope with `system((world, ...args) => { ... })` and call it as `update(world, ...args)`. Each wrapped system gets its own query views, so avoid creating one per frame.
- Query membership and tracking history stay shared. Use separate `createAdded()`, `createChanged()` or `createRemoved()` readers for independent consumption.
- You can query and update the world without a system. With `system()`, Koota can tell which system is using a query and optimize its loop independently.
- When the app owns the schedule, use `export const runSchedule = system((world, now: number) => { ... })` in `schedule.ts`. Keep any step array private. The headless loop calls `runSchedule` directly. A frontend's `renderFrame` system calls it before syncing the view. Keep the clock and frame loop in the host.

**Vite plugin**

- Add `koota()` from `koota/vite` to the Vite 8 config to enable hot module replacement (HMR) and optimize systems. With React, use `plugins: [react(), koota()]`. Inspect `Position.meta?.name` and `Position.meta?.source` for the declaration name and location in development. Metadata is optional and absent in production.
- HMR preserves the running world for compatible edits and requests a restart for incompatible ones. Keep top-level `system`, `createActions` and trait declarations in modules that export only Koota declarations. Existing references pick up edits to systems, schedule order and actions on the next call.
- Create the world in a function. Calling `createWorld()` at module scope requests a restart whenever an edit reaches that module. To edit subscriptions live, import the named `world` in a separate module. Adding or editing action commands works live. Removing or renaming a live command requires a restart.
- To refresh state built with old code, listen for `koota:afterUpdate` on `globalThis`. Its `detail.definitions` lists the declarations a save replaced, so check `definitions.includes(levelActions)`.
- By default, Vite reloads the affected page on restart. Workers warn and keep the previous definitions. To take over, listen for `koota:beforeReload` on `globalThis` and call `preventDefault()` synchronously. In a worker, forward the request to its owner. See `docs/frameworks/vite.md` for examples.
- `koota()` also optimizes systems in development and production builds, so write plain Koota code. It looks inside a function passed directly to a top-level `system()` or `createActions()` declaration, and in TypeScript inside a top-level function with a parameter typed `World`. Spawns of a fixed list of traits, entity reads and adds of a trait with a value are optimized anywhere. Write both callbacks of a nested walk inline so it can turn them into one loop. A build warning names a file of traits whose imports keep the plugin from reading it. Pass `koota({ optimize: false })` to turn it off, or an object such as `{ columns: false }` to turn off one optimization. See `docs/frameworks/vite.md` for what it does.

**Devtools**

- Mount `<Devtools world={world} />` from `koota/devtools/react`, or call `createDevtools(world)` from `koota/devtools` in an app without React. `world` takes one world or an array. Guard it with `import.meta.env.DEV` so Vite leaves it out of the production build.
- Add the `koota()` Vite plugin to show traits and systems by name and link them to their source.
- In a wide panel, picking a node in the Archetypes or Relations graph opens details beside it. Use the × in the details header to return to the full graph. In a narrow panel, use the back arrow.
- To pick entities in the app, check `world.has(IsDevtoolsInspecting)` in the frontend's pointer handlers. Add `IsDevtoolsHovered` to the entity under the pointer, remove it when the pointer leaves, and add `IsDevtoolsSelected` to open the entity in the panel. See `docs/advanced/devtools.md` for the options and the tags.

**Actions**

- Keep persistent state in traits. Hot updates rerun the `createActions` initializer, so use its closure only for values you can recreate, like query views and scratch buffers.

**Reading and writing**

- `set` and `changed` throw in development when the entity lacks the trait.
- Every call on a destroyed entity throws in development except `isAlive()`. Check it in code that can outlive the entity, such as ref cleanups, timers and promises.
- A removed trait's value is gone once the removal completes. Read it in `world.onRemove(Trait, callback)`, which runs for `remove` and `destroy` before anything is removed, so the hook can read every trait that is leaving. To read it later in a system, copy it in the hook. If the entity lives on, copy to another trait and query `world.query(LastPosition, Removed(Position))`. If it may be destroyed, push to a queue in a world trait.
- A hook runs in the middle of an operation. Pass it `world.whenSettled(callback)` to read the result once the structural changes have applied. One callback shared by several hooks runs once. Unsubscribing does not cancel a waiting call, and the callback only works with hooks of the world that made it.
- An entity id is reused as soon as its entity is destroyed, so do not key outside data by `entity.id()`.
- `get` returns `undefined` for a missing trait and for a tag. Check a tag with `has`.
- `get` on a schema trait returns a copy, so writing to it changes nothing. Write with `set`.
- `get` on a factory trait returns the stored object. Mutating it raises no change event, so call `entity.changed(Trait)` afterwards.
- To read or write another entity of a query, such as a relation target or a neighbor, call `get` on the view: `const [position, mass] = bodies.get(entity)`. It returns what `each` passes, one trait alone and several as a list, and takes `select` and `R` the same way: `bodies.select(R(Position)).get(entity)`. Prefer it to `entity.get` in a loop, since it copies nothing.
- What a view's `get` returns is borrowed. Use it before the next `get` on that view or the next `add`, `remove` or `destroy`. A tuple field is a tuple cursor as in `each`. The entity must be in the query, so check `bodies.has(entity)` when it may not be.
- Use a nonempty, fixed-length tuple like `trait({ range: [0, 0] })`. The tuple and its elements must exclude `null` and `undefined`. For variable-length arrays, use a factory like `trait({ points: (): number[] => [] })`.
- Pass a record type to `trait<T>()` when a default is narrower than its field. For example, `trait<{ stages: { damage: number }[] | null }>({ stages: null })`.
- Use `trait(schema)` for object schemas that implement Standard JSON Schema. Required inputs stay required. Defaults come from the output schema and must be primitives or fixed-length tuples. For typed columns, use `const fields = fromStandardSchema(schema)` and `trait({ ...fields, position: f32(fields.position) })`. Validate external data before writing it.
- For a value with no sensible default, use `trait(required<T>())` and add it with its value. Never `trait(() => null! as T)`.
- `world.destroy()` is final. `world.reset()` returns a world to how it was created and keeps the reference. It drops world traits and every hook, so run setup again. The React and Svelte hooks keep following the world, but an `on*` subscription made in an effect is dropped.

**Queries**

- `world.query(...)` returns a live view. Use `view.toArray()` to keep a copy of the current matches.
- Use `view.add(...traits)`, `view.remove(...traits)` or `view.destroyAll()` to change every match in one call. `add` preserves existing values. `view.destroy(count)` destroys up to `count` of the matches, and which ones is not promised.
- A deferred batch finds its matches when it runs. For example, `world.query(Position).add(Velocity)` includes entities spawned with `Position` earlier in the same scope. On sorted views, hooks run in view order.
- Each `Or` must match. `world.query(Active, Or(A, B), Or(C, D))` requires `Active && (A || B) && (C || D)`. Inside an `Or`, `Added(A, B)` and `Changed(A, B)` still require both inputs.
- Define a `Where` predicate once at module scope. An inline predicate registers a new query on every call.
- Create tracking modifiers once per reader at module scope, `const Changed = createChanged()`. A read consumes the changes, and the first read of `Added` or `Changed` returns every current match.
- `Removed(Trait)` from `createRemoved()` matches living entities that lost a plain trait and do not hold it now. The first read is empty, `each` gets no value and destroyed entities are never reported. Track a tag in both directions with `Or(Changed(Tag), Removed(Tag))`. Use `onRemove` for relations, identifiers and machines.
- A single mutation triggers `onEnter` at most once per entity and query. With `[Changed(Position), Active]`, spawning with both traits triggers one entry. Separate writes to `Position` each trigger another entry while the entity stays active.
- Always call a relation in a query and in its modifiers. Match any target with `ChildOf('*')`, as in `Not(ChildOf('*'))`, or use `ChildOf(Position)` to match children whose parent has Position. A bare `ChildOf` is a type error, and `world.query(ChildOf)` throws.

**Storage**

- Choose each column's type by wrapping its default, as in `trait({ position: f32([0, 0]), opacity: u8(255) })`. Pass ordinary values to `spawn` and `set`.
- `tables()` exposes the typed arrays. A tuple starts at `row * tupleLength`. A large array starts partway into its buffer, so pass the array itself on, not its `buffer`. `setColumnStagger(false)` before spawning starts every array at its buffer, at the cost of slower row walks over large tables. In `each`, a tuple cursor's `array` and `offset` give the same array and where the entity's tuple starts.
- A numeric tuple can be any length and can be made by code: `i32(Array(127).fill(0))`. A tuple cursor names each element, as in `$0`, for up to 16 elements. A longer tuple, or one of a length the type does not know, has `at`, `set`, `read`, `write`, `array` and `offset` only.
- Use a table as a record when row indices are stable and tracking an identity per row would waste time and memory. For example, `const Cells = trait([{ heat: f32(0) }])` gives each grid a table. Call `cells.resize(width * height)` on the live table from `grid.get(Cells)`, then index `cells.columns.heat[y * width + x]`. Read the arrays again after growth and call `grid.changed(Cells)` after writing. Use individual entities for rows that need their own traits, relations or events. A relation can also give each pair a table with `relation({ store: [{ cost: f32(0) }] })`.
- Integers (`i8`, `i16`, `i32`, `u8`, `u16`, `u32`) truncate fractions and wrap on overflow. Floats (`f16`, `f32`, `f64`) round to the chosen precision. `f16` requires `Float16Array` support.
- Scalar descriptors reserve numbers just below `-(2 ** -970)` in schema defaults. For a plain number in that range, use `() => value`.
- Plain traits start in tables. Each world moves a trait to sparse storage by itself when its removals keep coming, or when tags split entities into many small tables. It stays sparse until a `tables()` request or a reset. Leave storage undeclared by default, and declare a trait sparse when it is known to come and go.
- `Trait.storage` shows only the declared storage, or `'table'`.
- `tables()` is the one read that can change storage and row order. Code that must not affect the simulation, such as a renderer, reads with `each()` or requests only traits the simulation already keeps in tables.
- Set the storage before any world sees the trait and Koota never moves it. `trait().setStorage('sparse')` suits a flag that toggles every few frames, and `setStorage('table')` keeps a trait in tables.

**V8 and typed array loops**

- For a table stored as a record, `each` visits the owner once. You write the loop over its rows. If profiling shows that neighbor lookups in a large, fixed grid are slow, try capturing both the typed arrays and the row count. V8 can specialize the loop for those arrays. The gain can disappear across multiple grids, so benchmark with your app’s usual workload.

```ts
const Cells = trait([{ heat: f32(0), left: i32(0), next: f32(0) }])

function makeStep({ count, columns }: TraitRecord<typeof Cells>) {
  const { heat, left, next } = columns
  return () => {
    for (let i = 0; i < count; i++) next[i] = heat[left[i]]
  }
}
```

- After sizing the grid, bind the loop once with `const step = makeStep(grid.get(Cells)!)`. Call `step()` each frame and `grid.changed(Cells)` to notify subscribers. Recreate the closure if the count changes or any captured array is replaced. Keep columns from `query.tables()` local to the walk.

**Relations**

- The source owns the pair, `child.add(ChildOf(parent))`. Do not store a parent entity or an array of children in a trait.
- A hierarchy needs `autoDestroy: 'orphan'` or children outlive their parent. A single target needs `exclusive: true` or a second `add` keeps both.

## Conventions

The project's own conventions come first. Without any, use these.

- **Names.** Tags start with `Is` (`IsPlayer`), relations read as prepositions (`ChildOf`, `HeldBy`) and data traits are nouns (`Position`).
- **Systems.** Give each system one job, such as updating positions. Run it from a frame loop or an event handler.
- **Actions and systems.** An action is a command on the world, either a mutation or a structural change, and can be called from anywhere. "When X happens, do Y" is a system.
- **Entities over arrays.** Model a collection as many entities joined by a relation, not one entity holding an array.
- **Traits over classes.** Put data in traits and behavior in systems and actions. Keep a class only where another library needs one.

## Local Wasm experiment

When the workspace contains `packages/wasm`, see its README for the Vite plugin and the separate Rust core benchmark. Rust data traits use dense table columns in Wasm memory. Walk them with `each` or use `world.query(Position, Velocity).tables()` and iterate rows below `table.count`. Rust systems use `query.tables()` and `table.columns()`. Reacquire columns after structural changes. Use `each` for queries that match only part of a table. The separate Rust kernel uses the same table interface with numeric schemas and explicit sparse storage. The workspace typecheck and Wasm tests need the Rust target `wasm32-unknown-unknown`. Launch a demo with `pnpm examples wasm-boids`.

## React and Svelte

The bindings live in `koota/react` and `koota/svelte` and share their names, such as `useQuery`, `useTrait` and `useActions`. Before writing view code, read the reference for the project's framework. Each has the rules for the bindings and how an app is put together (frame loop, renderers, syncing entities to the DOM or Three.js, input).

- [references/react-app.md](references/react-app.md)
- [references/svelte-app.md](references/svelte-app.md)
