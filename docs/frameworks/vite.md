# Vite plugin

Add `koota()` to your Vite 8 config to [compile entity calls for isolated client worlds](#compiling-for-isolated-worlds) and enable hot module replacement (HMR) in development.

```ts
// vite.config.ts
import { koota } from 'koota/vite'
import { defineConfig } from 'vite'

export default defineConfig({ plugins: [koota()] })
```

With React, keep Fast Refresh enabled and use `plugins: [react(), koota()]` with `react` from `@vitejs/plugin-react`. Keep components and Koota declarations in separate modules so each plugin can handle its own edits.

The compiler requires TypeScript 7.1.1-rc or later. A client with JavaScript modules, unmapped components or a call the compiler cannot resolve [falls back to shared worlds](#calls-the-compiler-cannot-resolve) with a warning. For HMR alone, use `koota({ isolated: false })`.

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

For calls that need a world, the compiler uses the one `World` in scope. Pass it as a parameter, import it, or initialize a `const` before the call. Use explicit world methods if several worlds are in scope.

Components need no world of their own. When none is in scope, a React component or hook and a Svelte component read the world from context, the way `useTrait` does. Provide it with `WorldProvider` or `provideWorld`.

```tsx
function HealthBar({ player }: { player: Entity }) {
  // Compiles to world.get(player, Health) with the world from useWorld()
  return <progress value={player.get(Health)!.value} max={100} />
}
```

The compiler recognizes React components and hooks by name, such as `HealthBar` and `useHealth`, in `.tsx` files and in files that import React.

Two more cases need no world in your source.

- A callback that Koota calls with the world, such as the one passed to `createActions` or `system`, can leave the parameter out.
- A local function receives the world of its callers when every use of it in the file is a direct call.
- An exported function receives it too when every use of it in the project is a direct call from a place that has a world at hand. That is one in scope, a Koota callback or a component. Test files, named `.test.` or `.spec.` or kept in `__tests__`, do not count.

```ts
export const heal = system((world) => {
  world.query(Health).forEach((entity) => restore(entity))
})

// Compiles to restore(world, entity) and world.set(entity, Health, { value: 100 })
function restore(entity: Entity) {
  entity.set(Health, { value: 100 })
}
```

A helper shared by components needs no world either.

```ts
// Compiles to captureRef(world, entity) with the world each caller has
export function captureRef(entity: Entity) {
  return (object: Object3D) => void entity.set(Ref, object)
}
```

A class takes the world of whoever constructs it and keeps it on the instance, so its methods can run from subscriptions and render loops.

```ts
// new BlockView() compiles to new BlockView(world) with the world each caller has
export class BlockView {
  meshes = new Map<Entity, Mesh>()
  // Compiles to this.world.get(entity, Position)
  update = (entity: Entity) => this.meshes.get(entity)!.position.copy(entity.get(Position)!)
}
```

An instance works with one world, the one at hand where it was constructed. The rule covers instance members of a named class that is not extended and is only ever constructed with `new`.

The compiler passes the world one level only. An exported function or class whose caller would itself need the world passed in, a function passed around as a value, a subclass and a static method are out of its reach. Give those a world parameter or property and call its methods to keep isolated worlds.

Use direct, typed calls, including `player?.get(Health)`. A missing player skips the arguments and returns `undefined`. Narrow mixed unions first. The compiler cannot resolve untyped method calls with entity method names, indexed access or destructuring of entity methods.

### Calls the compiler cannot resolve

The plugin never fails a build that shared worlds would have built. When something keeps a module from compiling, the plugin logs a warning with the reason and uses shared worlds for the whole client, as if you had set `isolated: false`. That covers an entity call it cannot give a world, a file outside the TypeScript project, a missing `tsconfig.json` and a TypeScript version older than 7.1.1-rc. Fix the cause to return to isolated worlds, or set `isolated: false` to choose shared worlds without the warning.

The compiler changes the signature of a function or class only when it owns every use of it. A use it does not recognize, such as a function returned in an object, listed in an `export { }` statement or reached through a dynamic import, keeps the signature as written.

The plugin compiles TypeScript files under the Vite root, including React components in `.tsx` files. Linked TypeScript source outside the root, such as a workspace package, compiles too when the app's TypeScript project reaches it, with the world passed explicitly or in scope. In dependencies and other uncompiled code, pass in the owning world and call its methods directly. For example, a library can use `world.get(player, Health)` in either mode. If a dependency requires runtime entity methods, use `koota({ isolated: false })` for the app.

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

The same rules apply as in TypeScript. With no `World` in scope, the component reads the one from `provideWorld`. A `<script module>` block has no context and needs a world of its own. An optional call cannot contain `await`. Assign the awaited entity to a `const` first. Without a content mapper, a `.svelte` or `.vue` component moves the client to shared worlds with the same warning as a JavaScript module.

Server rendering runs without the transform. For a separately bundled production worker, add `worker: { plugins: () => [koota()] }` to the Vite config. Keep entities local to each environment.
