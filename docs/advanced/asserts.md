---
title: Assertions and warnings
description: Development checks and how to turn them off
nav: 10
---

Koota checks your calls while you develop and throws when one cannot be right, such as writing to a destroyed entity. These checks are called assertions. They are on in development and off in production.

```js
const entity = world.spawn(Position)
entity.destroy()

// ❌ Throws [ENTITY_ALIVE] with assertions enabled
entity.set(Position, { x: 10 })
```

Every error has a stable code such as `[ENTITY_ALIVE]`, `[TRAIT_PRESENT]` or `[RELATION_PRESENT]`, along with the entity, target or trait involved.

## What is checked

- **Entity lifetime:** entity methods require a live entity. A stale handle cannot reach the entity that reused its id.
- **Trait membership:** `set` and `markChanged` require the entity to have the trait, and a query view's `get` requires the entity to be in the query.
- **Relation validity:** adding a pair requires a live target in the same world. Setting a pair requires it to exist. A query and its modifiers require a target for a relation, or `'*'` for any.
- **Required values:** adding a trait or pair requires every [required](../trait/introduction.md#required-fields) value.
- **Identifier uniqueness:** assigning a key requires that no other entity holds it.
- **Machine transitions:** changing states requires an allowed transition when a table is provided.

Some calls are always safe. `get` on a missing trait returns `undefined`, adding a trait twice or removing an absent one does nothing, and `entity.isAlive()` and `world.has(entity)` can be asked about any entity.

> [!NOTE]
>
> - `each` does not check each row, and writes to the columns from `tables()` are raw and bypass these checks.
> - Koota accepts any trait value. Rules about values, such as health bounds, belong in your systems.
> - Assertions check before a call does its work. They do not roll back what a callback already did.

## Turning assertions on and off

By default, assertions are enabled unless `process.env.NODE_ENV` is `'production'`. A production build turns them off as the page loads, which leaves their code in the bundle. The [Vite plugin](../frameworks/vite.md) removes that code from a production build, about 3 kB gzipped.

To choose for yourself, or to remove the code without the plugin, define `__KOOTA_ASSERTS__` in your build. For example, in Vite:

```ts
import { defineConfig } from 'vite'

export default defineConfig(({ command }) => ({
  define: {
    // On for the dev server and off for builds
    __KOOTA_ASSERTS__: command === 'serve',
  },
}))
```

Use `true` to keep assertions in a production build. Use `false` to remove them and their conditions from the bundle entirely.

> [!WARNING]
> With assertions disabled, your code must get these calls right. An invalid call may read or write a recycled entity, write a trait the entity does not have, or leave relations inconsistent. Taken identifier keys and illegal machine transitions are still refused, but silently.

## Warnings

Koota warns when code works but takes a slow path, or when a setup is likely to go wrong. Warnings never change behavior.

- **Mixed tuples:** a trait whose tuple mixes numbers with other values, such as an Euler with its rotation order, warns once when the trait is created. Every number written to it allocates. Move the other values to their own field to keep the tuple fast. See [tuples](../trait/introduction.md#tuples).
- **More than one copy of koota:** entity methods are shared by a whole page or process. When a second copy of koota creates a world it takes them over, and entities of the first copy reach the wrong worlds. This comes from duplicate installs, mixing `import` and `require`, or resetting modules in tests. Load one copy, or create the worlds of one copy from [`koota/isolated`](../entity/introduction.md#isolated-worlds).

Warnings follow `NODE_ENV` like assertions do, and have their own flag.

```ts
export default defineConfig(({ command }) => ({
  define: {
    __KOOTA_WARNINGS__: command === 'serve',
  },
}))
```
