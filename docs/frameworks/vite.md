# Koota with Vite

Add `koota()` to your Vite 8 config. By default it enables hot updates in browser development. You can use it alongside a framework plugin or on its own.

```ts
// vite.config.ts
import { koota } from 'koota/vite'
import { defineConfig } from 'vite'

export default defineConfig({ plugins: [koota()] })
```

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

## Optimizing systems

Opt in with `koota({ optimize: true })` to optimize systems in browser development and production builds. The production output uses Koota's regular APIs. It contains no HMR client or development metadata.

```ts
import { R, system, trait } from 'koota'

const Position = trait({ x: 0 })
const Velocity = trait({ x: 1 })

export const move = system((world) => {
  world.query(Position, R(Velocity)).each((position, velocity) => {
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

Inside `each`, a direct read like `entity.get(Velocity).x` can use the velocity cursor already passed to the callback. A standalone `forEach` can use `each` with read-only cursors when it reads scalar fields from every record in a simple query and at least one record declares `.setStorage('table')`. This avoids changing iteration order when sparse records span multiple pages. It keeps explicit `entity.set()` calls so observers receive the same notifications at the same time. Saved snapshots, tuple reads and reads from other entities stay as written.

## What survives an edit

Use direct imports from `koota` or `koota/isolated`. Named imports, aliases and namespace imports work. Give each declaration a name at module scope, such as `export const move = system(...)`. A direct default export works too. Koota matches a declaration by its module and local name.

| Declaration                                    | What happens on save                                                                                                                                                                                      |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `system`                                       | The existing wrapper calls the new function, including when a schedule cached it.                                                                                                                         |
| `createActions`                                | On the next use in each world, the new initializer supplies the commands. Even a destructured command calls its new implementation. Store persistent state in the world since the initializer runs again. |
| `createWorld`                                  | The same world keeps its live entities.                                                                                                                                                                   |
| `trait`                                        | The trait keeps its identity and compatible fields retain their data.                                                                                                                                     |
| `relation`, `ordered`, `identifier`, `machine` | Unchanged definitions keep their identities, links, indexes and state.                                                                                                                                    |
| `createQuery`                                  | The next `world.query(key)` uses the new terms. Request a fresh view after changing terms.                                                                                                                |
| `createAdded`, `createChanged`                 | Each reader keeps its history.                                                                                                                                                                            |

Keep modules that you edit often focused on Koota declarations. Private helpers are fine. A module that also exports a plain function, a component, a constant or a re-export leaves update propagation to Vite and your framework. Plain functions that call Koota APIs are ordinary JavaScript functions. Wrap scheduled functions in `system()` to update references held outside the module.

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

For a factory trait such as `trait(() => new Mesh())`, the edited factory runs on future additions. Each existing entity keeps its original object.

Fields match by name. Removing a field discards its data. Renaming a field removes the old field and initializes a new one. Changing a field's type, tuple length or typed array, adding a required field without a default, switching storage or changing a tag into a record requires a fresh start.

If a definition changes incompatibly, Koota reports the declaration and module in the browser console and keeps the previous definition. This also applies to renaming a declaration or changing the configuration of a relation, identifier, machine or world. Correct the edit and save again to continue, or reload manually to start with the new definitions.

## Setup and cleanup

Keep startup code in a separate entry point when possible. In a module that declares a world, direct top-level `world.spawn`, `world.add`, `world.set` and `world.upsert` calls run once. Give spawned entities a name if you reorder them. Unnamed calls are matched by their order for each method.

The plugin replaces direct top-level Koota subscriptions such as `world.onAdd(Position, callback)` when the module updates and unsubscribes when Vite drops the module. Use a locally declared world or a named `world` import. Keep subscriptions inside functions, components and action initializers under your own cleanup.

Vite still evaluates other top-level code on an update. Manage timers, DOM events and other external resources in your app, for example with `import.meta.hot?.dispose(cleanup)`. A failed module evaluation cannot undo arbitrary side effects. A full page reload or a dev server restart that reloads the page starts a new world.
