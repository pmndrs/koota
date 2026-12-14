---
name: koota
description: Koota is an ECS state library for TypeScript with React and Svelte bindings. Use when code imports `koota`, `koota/react` or `koota/svelte`, or when writing, reviewing or debugging traits, entities, queries, relations, systems or actions built on it.
---

# Koota

For version-specific API details, check the installed package's `node_modules/koota/README.md` and follow its links to the bundled docs. If Koota is not installed yet, see https://github.com/pmndrs/koota.

## The shape of the API

```ts
import { createActions, createWorld, relation, trait, Global, Not, R, type World } from 'koota'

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
- In callback walks, hooks and `world.defer`, structural changes apply in call order when the outermost scope ends. `set` needs an existing trait, so pass initial values to `spawn` or `add`, or use `upsert`.
- A deferred `spawn` returns a handle you can use in relations and queued commands. Until it runs, `isAlive()` returns false and queries omit the entity.
- A `for...of` loop defers nothing. Wrap it in `world.defer` when it changes structure.
- Use `sortBy`, `sort` or an ordered relation when order matters. A sorted walk keeps its starting order. `sorted.has(entity)` checks current membership in the base query.
- `eachRow` runs once per matching row and passes the selected columns and the current row index. Column writes in `sorted.eachRow` update traits in place without emitting change events.
- `eachRow` cannot select a trait set to sparse beside one that is not. Select one kind or use `each`. A trait Koota made sparse moves back to join the selected table traits and stays while the query lives.
- Pass frame values with `R(Global(Time))` in `each`, `eachRow` and `eachTable`. The world value is read once per walk and passed in selection order. A missing world trait skips the walk. A world tag adds no argument. Only `each` accepts a writable `Global(Time)`.
- Use `eachTable((position, velocity, { count, offset, entities }) => ...)` for whole tables. Row `i` belongs to `entities[i]`. Process only `count` rows. `offset` counts rows in earlier tables. Prefer `eachRow` for sparse filters or sorted results. Neither detects column writes.
- `eachTable` keeps all row traits in tables, including filters, until the world resets or is destroyed, and brings back any Koota made sparse. A trait set to sparse makes it throw. Inside a walk, a hook or `world.defer` a trait returns once that ends, and until then the call runs on copies of the columns and writes them back when it ends.
- In `eachTable`, use `table.destroy(n)` for the last `n` entities or `table.destroyAll()` for the whole table.
- Use `eachTable` for buffer uploads. Upload `count` rows from each table starting at row `offset` in the destination buffer.
- Type a helper that takes a trait's columns with `Columns<typeof Gas>`, or `ReadonlyColumns<typeof Gas>` when it only reads. The readonly type accepts columns from plain and `R` terms.
- For all-pairs work, nest two `eachTable` calls and loop over both tables' rows inside the inner callback.

**Reading and writing**

- `set` and `changed` throw in development when the entity lacks the trait.
- Every call on a destroyed entity throws in development except `isAlive()`. Check it in code that can outlive the entity, such as ref cleanups, timers and promises.
- A removed trait's value is gone once the removal completes. Read it in `world.onRemove(Trait, callback)`, which runs for `remove` and `destroy` before anything is removed, so the hook can read every trait that is leaving.
- An entity id is reused as soon as its entity is destroyed, so do not key outside data by `entity.id()`.
- `get` returns `undefined` for a missing trait and for a tag. Check a tag with `has`.
- `get` on a schema trait returns a copy, so writing to it changes nothing. Write with `set`.
- `get` on a factory trait returns the stored object. Mutating it raises no change event, so call `entity.changed(Trait)` afterwards.
- To read or write other entities of a query, such as a relation target or a neighbor met during a walk, call `get` on the query view: `const [position, mass] = bodies.get(entity)`. It hands over what `each` hands its callback, one selected trait alone and several as a list. A value stays on its entity until the next `get` on the same view or the next `add`, `remove` or `destroy` in the world, so use it right away. Narrow it with `select`, mark traits you only read with `Read`, and take `get` off the view once before a hot loop: `const positionOf = bodies.select(Read(Position)).get`. Assign a tuple field whole to write it. The entity must be in the query, so check with `bodies.has(entity)` when it may not be.
- For the fastest low-level per-entity reads and writes, create `const positions = access(Position)` once at module level and call `positions.read(world, entity)`, `positions.readInto(world, entity, out)` or `positions.write(world, entity, value)`. It assumes the entity holds the trait: development builds throw `[TRAIT_PRESENT]` and production builds skip the check, so call `positions.has(world, entity)` first when it may be missing.
- A schema field cannot hold an object or array literal. Use a factory, `trait({ items: () => [] })`. An array of numbers such as `[0, 0, 0]` is a fixed length tuple.
- For a value with no sensible default, use `trait(required<T>())` and add it with its value. Never `trait(() => null! as T)`.
- `world.destroy()` is final. `world.reset()` returns a world to how it was created and keeps the reference. It drops world traits and every hook, so run setup again. The React and Svelte hooks keep following the world, but an `on*` subscription made in an effect is dropped.

**Queries**

- `world.query(...)` returns a live view. Use `view.toArray()` to keep a copy of the current matches.
- Use `view.add(...traits)`, `view.remove(...traits)` or `view.destroyAll()` to change every match in one call. `add` preserves existing values.
- A deferred batch finds its matches when it runs. For example, `world.query(Position).add(Velocity)` includes entities spawned with `Position` earlier in the same scope. On sorted views, hooks run in view order.
- Each `Or` must match. `world.query(Active, Or(A, B), Or(C, D))` requires `Active && (A || B) && (C || D)`. Inside an `Or`, `Added(A, B)` and `Changed(A, B)` still require both inputs.
- Define a `Where` predicate once at module scope. An inline predicate registers a new query on every call.
- Create tracking modifiers once per reader at module scope, `const Changed = createChanged()`. A read consumes the changes, and the first read of `Added` or `Changed` returns every current match.
- Match any target with `ChildOf('*')`, or use `ChildOf(Position)` to match children whose parent has Position. A bare `world.query(ChildOf)` throws.

**Storage**

- Choose each column's type by wrapping its default, as in `trait({ position: f32([0, 0]), opacity: u8(255) })`. Pass ordinary values to `spawn` and `set`.
- `eachRow` exposes typed arrays in both table and sparse storage. A tuple starts at `row * tupleLength`. Keep columns only for the callback.
- Integers (`i8`, `i16`, `i32`, `u8`, `u16`, `u32`) truncate fractions and wrap on overflow. Floats (`f16`, `f32`, `f64`) round to the chosen precision. `f16` requires `Float16Array` support.
- Scalar descriptors reserve numbers just below `-(2 ** -970)` in schema defaults. For a plain number in that range, use `() => value`.
- Plain traits live in tables, where adding or removing one moves the entity's row. Koota moves a trait to sparse storage by itself when it churns, or when a tag splits entities into many small tables, and moves it back if walks that read it come to cost more. Leave traits undeclared by default.
- Set the storage before any world sees the trait and Koota never moves it. `trait().setStorage('sparse')` suits a flag that toggles every few frames, and `setStorage('table')` keeps a trait in tables.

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

- [references/react-app.md](references/react-app.md)
- [references/svelte-app.md](references/svelte-app.md)
