# Vite plugin

Add `koota()` to your Vite 8 config to enable hot module replacement (HMR) in the browser during development and to [optimize systems](#optimizing-systems) in development and production builds. You can use it alongside a framework plugin or on its own.

```ts
// vite.config.ts
import { koota } from 'koota/vite'
import { defineConfig } from 'vite'

export default defineConfig({ plugins: [koota()] })
```

With React, keep Fast Refresh enabled and use `plugins: [react(), koota()]` with `react` from `@vitejs/plugin-react`. Keep components and Koota declarations in separate modules so each plugin can handle its own edits.

## Hot module replacement (HMR)

Compatible edits preserve the running world. Incompatible edits request a restart. Vite reloads the affected page by default. In a worker, the [owner handles the restart](#owning-the-restart).

### Edit a running system

```ts
// traits.ts
import { trait } from 'koota'

export const Position = trait({ x: 0 })
```

```ts
// systems.ts
import { system } from 'koota'
import { Position } from './traits'

export const move = system((world, dt: number) => {
  world.query(Position).each((position) => {
    position.x += 10 * dt
  })
})
```

```ts
// schedule.ts
import { system } from 'koota'
import { move } from './systems'

export const runSchedule = system((world, dt: number) => {
  move(world, dt)
})
```

```ts
// main.ts
import { createWorld } from 'koota'
import { runSchedule } from './schedule'
import { Position } from './traits'

const world = createWorld()
const player = world.spawn(Position)

setInterval(() => {
  runSchedule(world, 0.1)
  console.log(player.get(Position))
}, 100)
```

Change `10` to `20` and save. On the next tick the same player moves twice as fast from its current position.

You can also edit the order of work in `schedule.ts`. Export the system that runs the steps and keep any step arrays private. A frontend can compose its own `renderFrame` system by calling `runSchedule` before drawing. The app keeps its loop and picks up edits to either schedule on the next frame.

### What survives an edit

Use direct imports from `koota` or `koota/isolated`. Named imports, aliases and namespace imports work. Give each declaration a name at module scope, such as `export const move = system(...)`. A direct default export works too. Koota matches a declaration by its module and local name.

| Declaration                                     | What happens on save                                                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `system`                                        | The existing wrapper calls the new function, including when a schedule cached it.                                                          |
| `createActions`                                 | Active worlds pick up new and edited commands. Destructured commands keep working. Removing or renaming a live command requires a restart. |
| `createWorld`                                   | A function that creates a world is replaced like any other. A module that calls `createWorld()` at module scope requests a restart.        |
| `trait`                                         | The trait keeps its identity and compatible fields retain their data.                                                                      |
| `relation`, `ordered`, `identifier`, `machine`  | Unchanged definitions keep their identities, links, indexes and state.                                                                     |
| `query`                                         | The next `world.query(key)` and managed `onEnter` and `onExit` listeners use the new terms. Request a fresh view after changing terms.     |
| `createAdded`, `createChanged`, `createRemoved` | Each reader keeps its history.                                                                                                             |

Keep modules that you edit often focused on Koota declarations. Private helpers are fine. A module that also exports a plain function, a component, a constant or a re-export leaves update propagation to Vite and your framework. The first time an edit passes through such a module, the console names its other exports. Plain functions that call Koota APIs are ordinary JavaScript functions. Wrap scheduled functions in `system()` to update references held outside the module.

Each call to `Parent(targets)` captures the current terms of `targets`. Declare `query(Parent(targets))` alongside `targets` to update both in one edit. If you import `targets` from another module, call `world.query(Parent(targets))` inside the system to pick up changes on the next tick.

Koota prepares replacements for one module together. If an action initializer throws, its previous commands stay active. Replacement functions are private to the plugin's development client. There are no replacement methods to call from application code.

### Organizing actions

Keep traits in `traits.ts`. In `actions.ts`, an initializer can bind a live query view and reuse it across commands. Declare the query alongside the actions if you want to edit its terms.

```ts
// bodies/actions.ts
import { createActions, query } from 'koota'
import { Position, Velocity } from './traits'

export const bodies = query(Position, Velocity)

export const bodyActions = createActions((world) => {
  const view = world.query(bodies)
  return { count: () => view.length }
})
```

Editing `traits.ts` preserves the view across compatible schema changes. Editing `bodies` reruns the initializer with the new terms in every active world. A cached `count` command keeps working. If the query is declared in another module, call `world.query(bodies)` inside the command to pick up changes to its terms.

The initializer runs again in each world that has used these actions. Keep persistent state in traits and mutations in commands. An initializer can run during an edit that later fails. Read snapshots such as `record(Position)` inside the command when you need current defaults. Changing a trait schema or adding a machine in a module with active action initializers requires a fresh world. Keeping definitions separate avoids that restart.

### Inspecting a declaration

In development the plugin attaches `meta` to each of the declarations above. Read the local name and the original location of the factory call, even if the file uses TypeScript.

```ts
Position.meta?.name // 'Position'
move.meta?.name // 'move'
move.meta?.source // { file: '/project/src/systems.ts', line: 5, column: 20 }
```

Lines start at 1 and columns start at 0. A direct anonymous default export has the name `default`. The location follows the declaration after a successful edit. When inspecting `world.traits`, the backing traits of relations and identifiers carry the same metadata as their definitions.

The `DefinitionMeta` type is available from `koota`. The property is optional and non-enumerable. Production builds and code outside the plugin have no injected metadata.

### Reacting to an edit

Koota dispatches `koota:afterUpdate` on `globalThis` once per save, after every module has applied. Its `detail.definitions` lists the declarations that were replaced. They keep their identity, so compare them with the ones you import. Use it to refresh state that was built with the old code.

```ts
/// <reference types="koota/vite" />
import { levelActions } from './level/actions'

globalThis.addEventListener('koota:afterUpdate', ({ detail }) => {
  if (detail.definitions.includes(levelActions)) levelActions(world).rebuild()
})
```

A declaration that takes a function, such as a system or an action, is listed whenever its module runs again, including after an edit to something it imports. A declaration the save adds is not listed. A save that replaces nothing sends no event. If the module that listens can be replaced too, remove the listener in `import.meta.hot?.dispose`.

### Changing a trait

Try adding `y` to the example above.

```ts
export const Position = trait({ x: 5, y: 10 })
```

Existing records keep their `x` and gain `y: 10`. Newly spawned records default to `{ x: 5, y: 10 }`. The update preserves query membership and does not emit add or remove events. It supports both table and sparse storage. Read table columns again after an edit.

For a factory trait such as `trait(() => new Mesh())`, the edited factory runs on future additions. Each existing entity keeps its original object. A relation's `store` factory works the same way for new pairs.

A table that an entity owns, such as `trait([{ x: 0 }])`, keeps its rows, and new rows take the edited defaults. Adding, removing or changing its fields requires a fresh start.

Fields match by name. Removing a field discards its data. Renaming a field removes the old field and initializes a new one. Changing a field's type, tuple length or typed array, adding a required field without a default, switching storage or changing a tag into a record requires a fresh start.

React’s `useTrait` reads the migrated record even if the game is paused. Removing or renaming a declaration or changing the configuration of a relation, identifier, machine or world also triggers a restart.

### Owning the restart

Koota dispatches a cancelable `koota:beforeReload` event on `globalThis` in the page or worker that received the incompatible edit. Its `detail` contains the module `url` and the `reason`. When an edit reached a module-scope world through its imports, `dependencies` lists those imports as the module wrote them. An edit that arrives through several of them sends one event. Call `preventDefault()` synchronously to take over. The previous definitions stay available while you save progress and start a fresh game. Resetting a world alone keeps the old module definitions.

By default, Vite reloads only the affected page and runs any `vite:beforeFullReload` handlers. A shell that embeds a game in a same-origin iframe can replace just that frame.

```ts
// In the shell, attach on each frame load.
frame.addEventListener('load', () => {
  frame.contentWindow?.addEventListener('koota:beforeReload', (event) => {
    event.preventDefault()
    frame.contentWindow?.location.reload()
  })
})
```

In a module worker, Vite runs the same reload handlers. Koota warns and keeps the previous definitions. To let the owner recreate the worker, forward the request using your app's message protocol.

```ts
// simulation-worker.ts
/// <reference types="koota/vite" />

globalThis.addEventListener('koota:beforeReload', (event) => {
  event.preventDefault()
  postMessage({ type: 'restart', ...event.detail })
})
```

Koota sends no messages to the parent on its own. The event covers only restarts requested by Koota.

### Setup and cleanup

Create the world and its initial state in a function, and call it from the host.

```ts
// world.ts
import { createWorld as createKootaWorld } from 'koota'
import { Position } from './traits'

export function createWorld() {
  const world = createKootaWorld()
  world.spawn(Position)
  return world
}
```

A function that creates a world is an ordinary function. Editing it or anything it imports follows Vite's usual rules, and the next call uses the new code. The running world keeps the state it was created with. Reload the page to see new initial state.

A module that calls Koota's `createWorld()` at module scope would set its world up again each time it is evaluated, so Koota requests a restart instead. This covers edits to that module and edits that reach it through its imports. Koota never tries to infer which traits or entities the game still needs from the original setup.

To edit subscriptions live, put them in a separate module that imports a named `world` directly from the module that declares it with `createWorld()`. Direct top-level subscriptions such as `world.onAdd(Position, callback)` become active when the module finishes evaluating, including on the first import. Import the module before running work it should observe.

The plugin replaces these subscriptions on save and unsubscribes when Vite drops the module. Managed query listeners follow a changed query even when the listener lives in another module. Clean up subscriptions inside functions and components yourself.

Vite still evaluates other top-level code on an update. Manage timers, DOM events and other external resources in your app, for example with `import.meta.hot?.dispose(cleanup)`. A failed module evaluation cannot undo arbitrary side effects. A full page reload or a dev server restart that reloads the page starts a new world.

## Optimizing systems

The plugin rewrites systems to do less work at run time, in development and in production builds. Your source keeps using Koota's regular APIs.

```ts
import { system, trait } from 'koota'

const Position = trait({ x: 0 })
const Velocity = trait({ x: 1 })

export const move = system((world) => {
  world.query(Position, Velocity).each((position, velocity) => {
    position.x += velocity.x
  })
})
```

That system becomes the equivalent of this.

```js
// Made once. Velocity is only read, so it is marked with R
const moving = query(Position, R(Velocity))
// Made once, since it uses nothing from the system call
const advance = (position, velocity) => {
  position.x += velocity.x
}

export const move = system((world) => {
  // Still queries the world passed to the system
  world.query(moving).each(advance)
})
```

> [!NOTE]
> The plugin looks inside a function passed directly to a top-level `system()` or `createActions()` declaration. In TypeScript it also looks inside a top-level function for its first parameter typed `World`. [Spawns](#spawns) are optimized anywhere. It knows the traits defined earlier in the file and those imported by name from a relative file that imports only packages or files that themselves import only packages. The plugin warns about a file of traits that imports more than that. An `import type` does not count.

### Queries and callbacks

A query with fixed terms is made once and shared. A callback is made once when it uses nothing from the system call.

> [!NOTE]
> A callback that reads a system argument such as `dt` stays inside the system. A term that runs code, such as a predicate or a tracking reader, runs as written.

### Read-only inputs

The plugin marks a trait with `R` when a walk only reads it, so the walk skips change detection for that trait.

```ts
world.query(Position, Velocity, Mass).each((position, velocity) => {
  // Velocity is only read and Mass has no argument, so both get R
  position.x += velocity.x
})
```

> [!NOTE]
> A cursor that is passed to a helper, kept under another name or written through stays writable. So does a record that is an object of your own, such as a `Vector3`. Write `R` yourself in those cases, and for views you read with `tables` or `get`.

### Loops over columns

A walk whose callback only uses the fields of its records runs as a loop over the columns that [`tables()`](../query/introduction.md#whole-tables) hands out. The `move` system above is one.

> [!NOTE]
> The loop runs when every selected trait is in its tables and nobody observes the ones it writes. Any other walk runs the callback, so writes are still reported.

#### Reads of another entity

A walk can also read one other entity at each row through a view.

```ts
export const place = system((world, places) => {
  world.query(R(Local), World, PartOf('*')).each((local, part, actor) => {
    const base = places.get(actor)
    part.x = base.x + local.x
  })
})
```

> [!NOTE]
> The walk has to be over the query that names the relation. The view has to be made outside the callback and select one trait with `R`, its entities have to share a table and the fields read have to be single values, not tuples.

#### Nested walks

A walk written inside another becomes a loop inside its loop.

```ts
export const attract = system((world) => {
  const others = world.query(R(Position, Mass))
  world.query(R(Position), Velocity).each((position, velocity) => {
    others.each((other, mass) => {
      velocity.x += (other.x - position.x) * mass.value
    })
  })
})
```

> [!NOTE]
> Both callbacks have to be written inline. The inner walk has to be a statement of its own over a query of plain traits that it only reads.

### Calls by entity

A method such as `has` takes traits, pairs and entities, and finds out on each call which one it was given. The plugin reads that from the code and calls a function made for it. This applies in every function, not only in systems. For `world.has(entity)` and for the world's own traits, the world has to come from a system, an action or the first parameter typed `World` in a top-level function.

```ts
world.has(entity) // asks only whether the entity is alive
entity.has(Shield) // asks only for the trait, as world.has(entity, Shield) does
entity.has(ChildOf(parent)) // builds no pair
entity.targetFor(ChildOf)
```

Reading a trait copies only what the code uses.

```ts
entity.get(Stats)!.attack // reads one number and creates no record
entity.get(Shield)?.block // the same, or undefined without the trait
entity.get(Position)!.value[0] // reads one element and copies no tuple
const { x, y } = entity.get(Position)! // reads two fields
const position = entity.get(Position)!
position.x + position.y // the same
inventory.get(Contains(gold))!.amount // reads relation data without making the pair
world.get(Time)!.delta // reads one number of the world's own trait
```

> [!NOTE]
> A record that is returned, stored, passed on or written to is copied whole, as it is without the plugin. Development assertions still apply.

### Adds by entity

Adding a trait with its values written out passes the values straight to storage, with no object for the config. This applies in every function too.

```ts
entity.add(Heat({ value: 4 }))
```

> [!NOTE]
> The call has to add one plain trait with an object of its fields. A value made elsewhere, a spread, a pair or several traits at once are left as written. So is a trait with a tuple field, and every add in development.

### Queries by target and lookups by key

A query for the entities that point at a target is found by that target. Lookups that only read their array share one.

```ts
world.query(ChildOf(parent)) // builds no pair and no key
world.queryFirst(Holds(item), Not(Broken)) // the other terms have to be fixed
world.lookupAll(Team(key)) // returns the shared array
```

A walk over the entities of one target runs as a loop where it is written, since most targets have only a few.

```ts
for (const squad of squads) {
  world.query(MemberOf(squad), Health).each((health) => {
    health.value += 1
  })
}
```

> [!NOTE]
> The target has to be a variable or a field. An array that is returned, passed on, sorted or written to is your own. The loop follows the rules of [loops over columns](#loops-over-columns). Its target has to be a variable, the relation can hold no data and the other terms are traits, `R`, `Not` or `Self`.

### Spawns

Spawning a fixed list of traits writes the values straight to storage, with no object for each config. This works anywhere in a module. The world can be any name or field, such as `world`, `this.world` or `level.world`.

```ts
for (const enemy of level.enemies) {
  const speed = enemy.boss ? 1 : 2
  world.spawn(Position({ x: enemy.x }), Velocity({ x: speed }), ChildOf(parent))
}
```

A loop that only counts and spawns the same traits with their defaults adds all of its entities at once. The bounds, the world and the traits have to be names that are never reassigned, and a bound can be a number.

```ts
for (let i = 0; i < count; i++) world.spawn(Position, Velocity)
```

> [!NOTE]
> An argument can be a trait or a state, bare or called with one value, a machine or a pair. A config made before the spawn, a world that a call returns, an ordered relation, a spread outside such a loop or a list that names something twice is left as written. The entities of a loop are added one by one while a subscriber or a query listener hears of them, inside a walk or `world.defer`, and when a default is made by a function.

### Tuple elements

In an `each` callback, `at` and `set` with an index written out compile to the element itself, so development skips the index check as production does.

```ts
position.xy.at(0) // reads position.xy.$0
position.xy.set(0, x) // writes the same element and still reports the change
```

### Running totals

A number that walks add up is kept in a field the engine can store unboxed. Each system call gets its own total.

```ts
export const weigh = system((world) => {
  // A let of its own at the top of the system, changed with += and the like
  let total = 0
  world.query(Mass).each((mass) => {
    total += mass.value
  })
  return total
})
```

### Turning optimizations off

Pass `koota({ optimize: false })` to keep the code as written. Pass an object to turn off single optimizations.

```ts
koota({ optimize: { columns: false } })
// reads is an option of queries
koota({ optimize: { queries: { reads: false } } })
```

| Name            | What it does                                                                       |
| --------------- | ---------------------------------------------------------------------------------- |
| `queries`       | Makes a query with fixed terms once and gives each walk a compiled walk of its own |
| `queries.reads` | Infers `R` for a trait a walk only reads                                           |
| `callbacks`     | Makes a walk's callback once and keeps a running total in a field                  |
| `entities`      | Calls a function made for what an entity or a world is asked for or given          |
| `spawns`        | Spawns a fixed list of traits without creating configs, and a loop of them at once |
| `targets`       | Looks up a relation query by its target, and with `columns` walks it as a loop     |
| `lookups`       | Looks up the owners of a key without a new array each time                         |
| `tuples`        | Compiles `at` and `set` with an index inside the tuple to the element itself       |
| `columns`       | Runs a walk of whole columns as a loop over them                                   |

> [!NOTE]
> The plugin defines `__KOOTA_OPTIMIZED__` as `true` or `false` for client code. It is undefined in a build the plugin takes no part in, so test it with `typeof` first. An optimized build keeps top-level `const` declarations, which Vite 8 writes as `var` by default. A production build the plugin takes part in also defines `__KOOTA_ASSERTS__` and `__KOOTA_WARNINGS__` as `false` unless you define them, which removes the [development checks](../advanced/asserts.md#turning-assertions-on-and-off) from the bundle.
