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

| Declaration                                    | What happens on save                                                                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `system`                                       | The existing wrapper calls the new function, including when a schedule cached it.                                                          |
| `createActions`                                | Active worlds pick up new and edited commands. Destructured commands keep working. Removing or renaming a live command requires a restart. |
| `createWorld`                                  | A function that creates a world is replaced like any other. A module that calls `createWorld()` at module scope requests a restart.        |
| `trait`                                        | The trait keeps its identity and compatible fields retain their data.                                                                      |
| `relation`, `ordered`, `identifier`, `machine` | Unchanged definitions keep their identities, links, indexes and state.                                                                     |
| `createQuery`                                  | The next `world.query(key)` and managed `onEnter` and `onExit` listeners use the new terms. Request a fresh view after changing terms.     |
| `createAdded`, `createChanged`                 | Each reader keeps its history.                                                                                                             |

Keep modules that you edit often focused on Koota declarations. Private helpers are fine. A module that also exports a plain function, a component, a constant or a re-export leaves update propagation to Vite and your framework. The first time an edit passes through such a module, the console names its other exports. Plain functions that call Koota APIs are ordinary JavaScript functions. Wrap scheduled functions in `system()` to update references held outside the module.

Each call to `Parent(targets)` captures the current terms of `targets`. Declare `createQuery(Parent(targets))` alongside `targets` to update both in one edit. If you import `targets` from another module, call `world.query(Parent(targets))` inside the system to pick up changes on the next tick.

Koota prepares replacements for one module together. If an action initializer throws, its previous commands stay active. Replacement functions are private to the plugin's development client. There are no replacement methods to call from application code.

### Organizing actions

Keep traits in `traits.ts`. In `actions.ts`, an initializer can bind a live query view and reuse it across commands. Declare the query alongside the actions if you want to edit its terms.

```ts
// bodies/actions.ts
import { createActions, createQuery } from 'koota'
import { Position, Velocity } from './traits'

export const bodies = createQuery(Position, Velocity)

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

The plugin optimizes systems in browser development and production builds. The source keeps using Koota's regular APIs. The production output contains no HMR client or development metadata. Pass `koota({ optimize: false })` to keep the code as written. The plugin then only enables HMR and does nothing in a build.

Pass an object to turn single optimizations off. Each is on unless it is set to `false`. One that works on what another makes is an option of that one, which takes an object in place of `true`.

```ts
koota({ optimize: { columns: false } })
koota({ optimize: { queries: { reads: false } } })
```

| Name            | What it does                                                                       |
| --------------- | ---------------------------------------------------------------------------------- |
| `queries`       | Makes a query with fixed terms once and gives each walk a compiled walk of its own |
| `queries.reads` | Infers `R` for a trait a walk only reads                                           |
| `callbacks`     | Makes a walk's callback once and keeps a running total in a field                  |
| `entities`      | Reads a record of an entity through the walk's cursor or a reader for the trait    |
| `spawns`        | Spawns a fixed list of traits without creating configs                             |
| `targets`       | Looks up a relation query by its target                                            |
| `lookups`       | Looks up the owners of a key without a new array each time                         |
| `tuples`        | Compiles `at` and `set` with an index inside the tuple to the element itself       |
| `columns`       | Runs a walk of whole columns as a loop over them                                   |

The plugin defines the constant `__KOOTA_OPTIMIZED__` as `true` or `false` for client code, so code can tell at runtime whether it was optimized. The constant is undefined in a build without the plugin, which includes a build with `optimize: false`, so test it with `typeof` first.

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

The plugin can turn that system into the equivalent of the following code.

```js
const moving = createQuery(Position, R(Velocity))
const advance = (position, velocity) => {
  position.x += velocity.x
}

export const move = system((world) => {
  world.query(moving).each(advance)
})
```

The key is shared, and every call still queries the world passed to the system. A callback that reads a system argument like `dt` stays inside the system. A key can be lifted even when its callback stays local.

The plugin looks inside functions passed directly to top-level `system()` declarations. In a TypeScript file it treats a top-level function the same way when its first parameter is typed as `World` imported from `koota`, such as `export function move(world: World)`. A function that is async or a generator is left as written. It recognizes earlier `const` definitions in the same file and direct named imports from relative files that declare their own traits and import only packages at runtime. It can reuse static terms in `query`, `queryFirst` and `select`. A walk written as `world.query(...).each(...)` gets a compiled walk of its own, so two walks of the same terms do not slow each other. A selection of fixed terms that is used where it is written, such as `view.select(Row).get(entity)`, is found without comparing its terms and gets a lookup of its own. Dynamic relation targets, tracking readers and user predicates keep their original evaluation.

In this example the callback only reads `velocity.x`, so the plugin can infer `R(Velocity)`. The walk can skip change detection for that input. The plugin also infers `R` for a record the callback takes no argument for, for reads inside a nested function, for tuple elements read with `$0`, `at` or `read`, and for a callback passed by name when the function is declared in the same file. An ordered list is always an input, since the list reports its own edits.

A record or a field made by a function counts when the function only writes out an object of numbers, as in `trait(() => ({ x: 0, y: 0 }))` or `{ size: () => ({ w: 1, h: 1 }) }`. Reading those numbers is a read.

A field whose default is not written out as a literal, such as `position: vec3.create()` or `delta: 1 / 60`, is settled once, when the query is made. The trait knows by then what the field holds. Its reads count when that is a value or a tuple, and the input stays writable when a function fills the field with an object.

Inference covers a walk written out with its query or its selection, such as `world.query(A, B).each(...)` or `view.select(A).each(...)`. It also covers a view kept in a `const` when the code only walks it with `each` or reads its `length` or `first`. A term is then an input when every walk only reads it.

A cursor passed to a helper, assigned to an alias or written through stays writable. So does a record that is an object of your own, such as a `Vector3` or an element, since the plugin cannot see what a method does to it. Write `R` yourself in those cases, and for views you read with `tables` or `get`. An inferred `R` acts like one you write, so a walk of sparse records may visit them a page at a time.

When a query includes `Self`, the plugin can replace reads from that entity with reads from the corresponding cursor in `each`. For example, `const { x, y } = entity.get(Position)!` can read from the position cursor, and `entity.get(Velocity)!.xy[0]` can become `velocity.xy.$0`. The values are read at the same point in the callback. Saved records, whole tuples and dynamic indices keep their original behavior.

A walk with `each` can also run as a loop over the columns that [`tables()`](../query/introduction.md#whole-tables) hands out. The plugin writes the callback a second time in that form, and each walk runs it when every selected trait is in its tables and nobody observes the ones it writes. Any other walk runs the callback, so storage stays free to change and writes are still reported. This covers a callback that reaches its records only for their fields, as in `position.x` or `position.xy.$0`, with traits of the world passed through `Global` and the entity through `Self`. Asking that entity whether it `has` a trait or a state reads a mark at its row. The query can also filter its entities by a tag, `Not`, a machine or one of its states. The view can be written out with the walk, kept in a `const` or made with `select`. A running total stays in a local variable while the loop runs. A callback that takes a relation's targets, hands a record on or holds a nested function is left as written.

In an `each` callback, `position.xy.at(0)` and `position.xy.set(0, x)` with an index written out compile to `position.xy.$0`, so development skips the index check as production does. Writes still report changes. The same holds for an index under a `const` in the file and for a `for` loop that counts inside the tuple. Any other index stays as written.

Reading a trait from any other entity copies only what the code around it uses. This applies in every function, not only in systems. Development and production builds run the same optimized code for these reads, queries by target and spawns. Development assertions still apply to them, so a read of a destroyed entity or a spawn that leaves out a required value throws as it does in the code as written.

```ts
entity.get(Stats)!.attack // reads one number and creates no record
entity.get(Shield)?.block // the same, or undefined without the trait
entity.get(Position)!.value[0] // reads one element and copies no tuple
const { x, y } = entity.get(Position)! // reads two fields
const stats = entity.get(Stats)! // copies the fields used below
return stats.attack - stats.defense
```

A record that is returned, stored, passed on or written to is copied whole, as it is without the plugin.

The data of a relation is read the same way, without making the pair. The target has to be a variable or a field.

```ts
inventory.get(Contains(gold))!.amount // reads one number
inventory.get(Contains(gold))?.amount // the same, or undefined without the pair
```

A read stays as written where it could run before the module that holds it has. That is a `function` declaration which is exported, or called by another `function` declaration, in a module that imports a file with imports of its own. Another module in an import cycle can call such a function early. The same holds for a query by target and a lookup by key, described next.

A query for the entities that point at a target, such as `world.query(ChildOf(parent))` or `world.queryFirst(Holds(item), Not(Broken))`, is looked up by its target. The call no longer builds the pair and its key each time. The target has to be a variable or a field, and every other term has to be fixed.

`world.lookupAll(Team(key))` returns a new array each time. Where the code only reads that array, lookups of the same key share one until an owner of the key comes or goes, and the array you hold stays as it was. Reading means a `for...of` loop, `length`, an element, a spread into another array, or a method such as `includes`, `indexOf`, `map` or `some` with the callback written out. An array that is returned, passed on, sorted or written to is your own, as it is without the plugin. So is one from a lookup in a scope.

Spawning a fixed list of traits writes the values straight to storage, without an object for each config. This applies to `world.spawn(Position({ x }), Velocity)` on the world passed to a top-level `system()` or `createActions()`, or to a top-level function typed to take a `World`, including in the functions inside it. An argument can be a trait or a state, bare or called with one value, a machine, or a pair such as `ChildOf(parent)` or `Name('kris')`. A list that names something twice, an ordered relation or a spread is left as written. A spawn that has to wait for a walk or a hook, or that places a sparse trait which is no state, still runs the regular way.

A standalone `forEach` can use `each` with read-only cursors, `Self` and an optional `Index` when it reads scalar fields from every record in a simple query and at least one record declares `.setStorage('table')`. This avoids changing iteration order when sparse records span multiple pages. It keeps explicit `entity.set()` calls so observers receive the same notifications at the same time.

For running totals, the plugin can move a number into a field that the engine can store unboxed. Each system call gets its own total, even across nested calls and worlds.

```ts
export const weigh = system((world) => {
  let total = 0
  world.query(Mass).each((mass) => {
    total += mass.value
  })
  return total
})
```

Use a separate `let` declaration initialized with a number at the top level of the system body. The plugin recognizes `+=`, `-=`, `*=`, `/=`, `++` and `--` inside synchronous `each` and `forEach` callbacks. Reassignment elsewhere or capture by another function leaves the variable alone.

The optimized build keeps top-level `const` declarations. Vite 8 turns them into `var` by default, and V8 only treats a `const` as a fixed value when it compiles a function that reads it.
