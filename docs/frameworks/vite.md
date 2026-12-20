# Vite plugin

Add `koota()` to your Vite 8 config to [compile entity calls for isolated client worlds](#compiling-for-isolated-worlds) and enable hot module replacement (HMR) in development.

```ts
// vite.config.ts
import { koota } from 'koota/vite'
import { defineConfig } from 'vite'

export default defineConfig({ plugins: [koota()] })
```

With React, keep Fast Refresh enabled and use `plugins: [react(), koota()]` with `react` from `@vitejs/plugin-react`. Keep components and Koota declarations in separate modules so each plugin can handle its own edits.

The compiler requires TypeScript 7.1.1-rc or later. A client with JavaScript modules or unmapped components [falls back to shared worlds](#javascript-modules). For HMR alone, use `koota({ isolated: false })`. Query and callback [optimizations](#optimizing-systems) are opt-in in either mode.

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
| `createWorld`                                  | Editing the module that calls `createWorld()` requests a restart before running setup again.                                               |
| `trait`                                        | The trait keeps its identity and compatible fields retain their data.                                                                      |
| `relation`, `ordered`, `identifier`, `machine` | Unchanged definitions keep their identities, links, indexes and state.                                                                     |
| `createQuery`                                  | The next `world.query(key)` and managed `onEnter` and `onExit` listeners use the new terms. Request a fresh view after changing terms.     |
| `createAdded`, `createChanged`                 | Each reader keeps its history.                                                                                                             |

Keep modules that you edit often focused on Koota declarations. Private helpers are fine. A module that also exports a plain function, a component, a constant or a re-export leaves update propagation to Vite and your framework. Plain functions that call Koota APIs are ordinary JavaScript functions. Wrap scheduled functions in `system()` to update references held outside the module.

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

Koota dispatches a cancelable `koota:beforeReload` event on `globalThis` in the page or worker that received the incompatible edit. Its `detail` contains the module `url` and the `reason`. Call `preventDefault()` synchronously to take over. The previous definitions stay available while you save progress and start a fresh game. Resetting a world alone keeps the old module definitions.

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

Keep world creation and initial state together in a dedicated module such as `world.ts`. This applies whether you call Koota's `createWorld()` at module scope or inside a factory. Editing that module requests a restart. Koota never tries to infer which traits or entities the game still needs from the original setup.

To edit subscriptions live, put them in a separate module that imports a named `world` directly from the module that declares it with `createWorld()`. Direct top-level subscriptions such as `world.onAdd(Position, callback)` become active when the module finishes evaluating, including on the first import. Import the module before running work it should observe.

The plugin replaces these subscriptions on save and unsubscribes when Vite drops the module. Managed query listeners follow a changed query even when the listener lives in another module. Clean up subscriptions inside functions and components yourself.

Vite still evaluates other top-level code on an update. Manage timers, DOM events and other external resources in your app, for example with `import.meta.hot?.dispose(cleanup)`. A failed module evaluation cannot undo arbitrary side effects. A full page reload or a dev server restart that reloads the page starts a new world.

## Optimizing systems

Opt in with `koota({ optimize: true })` to optimize systems in browser development and production builds. The production output uses Koota's regular APIs. It contains no HMR client or development metadata.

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

The plugin looks inside functions passed directly to top-level `system()` declarations. It recognizes earlier `const` definitions in the same file and direct named imports from relative files that declare their own traits and import only Koota at runtime. It can reuse static terms in `query`, `queryFirst` and `select`. Dynamic relation targets, tracking readers and user predicates keep their original evaluation.

In this example the callback only reads `velocity.x`, so the plugin can infer `R(Velocity)`. The walk can skip change detection for that input. A cursor passed to a helper, assigned to an alias or written through stays writable. Inference is limited to standalone walks on a direct query. If sparse storage could change the order, the callback must use only its row parameters and capture nothing.

When a query includes `Self`, the plugin can replace reads from that entity with reads from the corresponding cursor in `each`. For example, `const { x, y } = entity.get(Position)!` can read from the position cursor, and `entity.get(Velocity)!.xy[0]` can become `velocity.xy.$0`. The values are read at the same point in the callback. Saved records, whole tuples, dynamic indices and reads from other entities keep their original behavior.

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

## Compiling for isolated worlds

Keep importing from `koota` and include your client source in one TypeScript project. The plugin follows project references such as a root `tsconfig.json` pointing to `tsconfig.app.json`.

```ts
import { createWorld, trait } from 'koota'

const Health = trait({ value: 100 })
const world = createWorld()
const player = world.spawn(Health)
player.set(Health, { value: 90 }) // Compiles to world.set(player, Health, { value: 90 })
```

In development and production, `koota()` redirects client imports of `createWorld` to `koota/isolated` and leaves `Number.prototype` alone. Without the plugin, the same source uses shared worlds. With `isolated: false`, the plugin keeps that runtime and skips entity compilation for the entire client.

**Keep each entity with the world that spawned it.** The compiler checks scope. Only the app can guarantee ownership. Two worlds can assign the same handle to different entities, so keep maps keyed by entity per world and never pass entities between worlds. This rule applies with or without the compiler.

For calls that need a world, keep exactly one `World` in scope. Pass it as a parameter, import it, or initialize a `const` before the call. In React, use `const world = useWorld()`. Use explicit world methods if the compiler cannot identify one world.

Use direct, typed calls, including `player?.get(Health)`. A missing player skips the arguments and returns `undefined`. Narrow mixed unions first. The compiler rejects untyped method calls with entity method names, indexed access and destructuring of entity methods.

The plugin compiles TypeScript files under the Vite root, including React components in `.tsx` files. In dependencies and other uncompiled code, pass in the owning world and call its methods directly. For example, a library can use `world.get(player, Health)` in either mode. If a dependency requires runtime entity methods, use `koota({ isolated: false })` for the app.

### JavaScript modules

JavaScript has no types to compile from. When a `.js` or `.jsx` module under the Vite root is part of the client, the plugin logs a warning that names the file and uses shared worlds for the whole client, as if you had set `isolated: false`. Convert the file to TypeScript to keep isolated worlds, or set `isolated: false` to choose shared worlds without the warning. In development, the page reloads once if the module loads after the app has started.

### Svelte components

The plugin compiles the script and markup of a component when TypeScript can read it through a [content mapper](https://github.com/sveltejs/language-tools/tree/master/packages/typescript-content-mapper). For Svelte, install `@sveltejs/ts-content-mapper` and add it to the `tsconfig.json` that includes your components.

```json
{
  "contentMappers": [{ "package": "@sveltejs/ts-content-mapper" }],
  "include": ["src/**/*.ts", "src/**/*.svelte"]
}
```

```svelte
<script lang="ts">
  import type { Entity } from 'koota'
  import { Health } from './traits'
  import { world } from './world'

  let { player }: { player: Entity } = $props()
</script>

<!-- Compiles to world.destroy(player) and world.has(player, Health) -->
<button onclick={() => player.destroy()}>Remove</button>
<p>{player.has(Health)}</p>
```

The same rules apply as in TypeScript. Keep one `World` in scope of the component, such as an import or `const world = useWorld()`. An optional call cannot contain `await`. Assign the awaited entity to a `const` first. Without a content mapper, a `.svelte` or `.vue` component moves the client to shared worlds with the same warning as a JavaScript module.

Server rendering runs without the transform. For a separately bundled production worker, add `worker: { plugins: () => [koota()] }` to the Vite config. Keep entities local to each environment.

You can combine `isolated` with `optimize`. Scalar reads from the current row can still use its cursor. For repeated lookups of other entities, a read-only query view can be faster than `world.get`. Use it when you know the entity belongs to the view and can consume the cursor before the next lookup.
