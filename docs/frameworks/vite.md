# Hot updates with Vite

Add `koota()` to your Vite 8 config. It runs in the browser during development. You can use it alongside a framework plugin or on its own.

```ts
// vite.config.ts
import { koota } from 'koota/vite'
import { defineConfig } from 'vite'

export default defineConfig({ plugins: [koota()] })
```

With React, keep Fast Refresh enabled and use `plugins: [react(), koota()]` with `react` from `@vitejs/plugin-react`. Keep components and Koota declarations in separate modules so each plugin can handle its own edits.

**Keep playing whenever the current world can run the new code.** Compatible edits preserve the simulation. If an edit requires a fresh world, Vite reloads the affected page by default. In a worker, the [owner handles the restart](#owning-the-restart). For a syntax error or a thrown action initializer, correct the code and save again.

## Edit a running system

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
// main.ts
import { createWorld } from 'koota'
import { move } from './systems'
import { Position } from './traits'

const world = createWorld()
const player = world.spawn(Position)
const schedule = [move]

setInterval(() => {
  for (const step of schedule) step(world, 0.1)
  console.log(player.get(Position))
}, 100)
```

Change `10` to `20` and save. On the next tick the same player moves twice as fast from its current position. The schedule holds the same function. Koota leaves the loop, the order of systems and any changes to that order to your app.

## What survives an edit

Use direct imports from `koota` or `koota/isolated`. Named imports, aliases and namespace imports work. Give each declaration a name at module scope, such as `export const move = system(...)`. A direct default export works too. Koota matches a declaration by its module and local name.

| Declaration                                    | What happens on save                                                                                                                                                                                  |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `system`                                       | The existing wrapper calls the new function, including when a schedule cached it.                                                                                                                     |
| `createActions`                                | On save, the initializer runs again in each world that has used these actions. The same object exposes the updated commands. Destructured commands keep working. Store persistent state in the world. |
| `createWorld`                                  | The same world keeps its live entities.                                                                                                                                                               |
| `trait`                                        | The trait keeps its identity and compatible fields retain their data.                                                                                                                                 |
| `relation`, `ordered`, `identifier`, `machine` | Unchanged definitions keep their identities, links, indexes and state.                                                                                                                                |
| `createQuery`                                  | The next `world.query(key)` and managed `onEnter` and `onExit` listeners use the new terms. Request a fresh view after changing terms.                                                                |
| `createAdded`, `createChanged`                 | Each reader keeps its history.                                                                                                                                                                        |

Keep modules that you edit often focused on Koota declarations. Private helpers are fine. A module that also exports a plain function, a component, a constant or a re-export leaves update propagation to Vite and your framework. Plain functions that call Koota APIs are ordinary JavaScript functions. Wrap scheduled functions in `system()` to update references held outside the module.

Koota prepares replacements for one module together. If an action initializer throws, its previous commands stay active. Replacement functions are private to the plugin's development client. There are no replacement methods to call from application code.

## Organizing actions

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

Initializers can run during an edit that later fails. Keep them free of side effects and put mutations in commands. Read snapshots such as `record(Position)` inside the command when you need current defaults. Changing a trait schema or adding a machine in a module with active action initializers requires a fresh world. Keeping definitions separate avoids that restart.

## Inspecting a declaration

In development the plugin attaches `meta` to each of the declarations above. Read the local name and the original location of the factory call, even if the file uses TypeScript.

```ts
Position.meta?.name // 'Position'
move.meta?.name // 'move'
move.meta?.source // { file: '/project/src/systems.ts', line: 5, column: 20 }
```

Lines start at 1 and columns start at 0. A direct anonymous default export has the name `default`. The location follows the declaration after a successful edit. When inspecting `world.traits`, the backing traits of relations and identifiers carry the same metadata as their definitions.

The `DefinitionMeta` type is available from `koota`. The property is optional and non-enumerable. Production builds and code outside the plugin have no injected metadata.

## Changing a trait

Try adding `y` to the example above.

```ts
export const Position = trait({ x: 5, y: 10 })
```

Existing records keep their `x` and gain `y: 10`. Newly spawned records default to `{ x: 5, y: 10 }`. The update preserves query membership and does not emit add or remove events. It supports both table and sparse storage. Read table columns again after an edit.

For a factory trait such as `trait(() => new Mesh())`, the edited factory runs on future additions. Each existing entity keeps its original object. A relation's `store` factory works the same way for new pairs.

Fields match by name. Removing a field discards its data. Renaming a field removes the old field and initializes a new one. Changing a field's type, tuple length or typed array, adding a required field without a default, switching storage or changing a tag into a record requires a fresh start.

React’s `useTrait` reads the migrated record even if the game is paused. Removing or renaming a declaration or changing the configuration of a relation, identifier, machine or world also triggers a restart.

## Owning the restart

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

## Setup and cleanup

Keep startup code in a separate entry point when possible. In a module that declares a world, direct top-level `world.spawn`, `world.add`, `world.set` and `world.upsert` calls run once. Give spawned entities a name if you reorder them. Unnamed calls are matched by their order for each method. Adding or removing startup calls requires a fresh world. Edits to their arguments take effect on the next page load.

The plugin replaces direct top-level Koota subscriptions such as `world.onAdd(Position, callback)` when the module updates and unsubscribes when Vite drops the module. Declare the world locally or import a named `world` directly from the module that declares it with `createWorld()`. Managed query listeners follow a changed query even when the listener lives in another module. Clean up subscriptions inside functions and components yourself.

Vite still evaluates other top-level code on an update. Manage timers, DOM events and other external resources in your app, for example with `import.meta.hot?.dispose(cleanup)`. A failed module evaluation cannot undo arbitrary side effects. A full page reload or a dev server restart that reloads the page starts a new world.
