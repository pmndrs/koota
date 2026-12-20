---
title: Identifiers
description: Exclusive or shared scalar keys for entities
nav: 7
---

An identifier gives entities a key you can look them up by, such as a name or a network id. `identifier()` defines a namespace of keys. Within each world, an entity has at most one key per namespace, and each key has at most one owner.

```ts
import { identifier } from 'koota'

// Keys are strings by default
const Name = identifier()
// Or finite numbers
const WireId = identifier<number>()

const player = world.spawn(Name('kris'), WireId(123), Position)

world.lookup(Name('kris')) // player, or undefined if absent
world.lookup(WireId(123)) // player
```

Koota has no built-in `Name`. Define your identifiers once and export them so callers share the same namespace.

## Reading and changing keys

An identifier is added and removed like a trait and read like a relation.

```ts
player.targetFor(Name) // 'kris'
player.has(WireId) // true, the entity has some wire id
player.has(WireId(123)) // true, the entity has this wire id

// Adding a new key replaces the old one
player.add(WireId(456))
world.lookup(WireId(123)) // undefined
world.lookup(WireId(456)) // player

// Removing the identifier frees its key
player.remove(WireId)
```

A key that another entity already owns is refused, and throws `[IDENTIFIER_TAKEN]` with [assertions](asserts.md) enabled. Look up first to find or create.

```ts
const player = world.lookup(Name('kris')) ?? world.spawn(Name('kris'), Position)
```

This holds inside a walk, hook or `world.defer` too, where structural changes are deferred until the scope ends. A deferred `spawn` or `add` takes its free exclusive keys at the call, so `lookup` returns that entity for the rest of the scope and a repeated find or create makes one entity.

```ts
world.query(NeedsCamera).each(() => {
  // The first row spawns and every later row finds the same handle
  const camera = world.lookup(Name('camera')) ?? world.spawn(Name('camera'), Position)
})
```

> [!NOTE]
>
> - Only the key is taken early. Until the scope ends the entity does not have the identifier, matches no query by it and runs no hooks for it.
> - Removals and destroys apply when the scope ends, so a key held at the call stays with its owner until then.
> - A [scoped](#scoped-identifiers) key is reserved under the parent the entity was given earlier in the scope, or else its current parent. Name the parent before or with the key.
> - Shared keys are not reserved.
> - Destroying an entity or resetting the world frees its keys. A key can then belong to a new entity.
> - `player.remove(WireId(123))` only removes the key if it is the current one.
> - Keys are compared exactly. Numbers and strings are distinct, and `'*'` is a literal key. Objects, `null`, `undefined`, `NaN` and infinities are rejected.
> - Identifiers have no trait data, so use `targetFor` and `add` where a trait would use `get` and `set`.

## Shared keys

For values that multiple entities can share, such as user-entered names, set `exclusive: false`. Use `lookupAll` to get every owner.

```ts
const DisplayName = identifier({ exclusive: false })
const first = world.spawn(DisplayName('kris'), Position)
const second = world.spawn(DisplayName('kris'), Position)

world.lookupAll(DisplayName('kris')) // [first, second]

second.add(DisplayName('sam')) // Replaces only second's name
world.lookupAll(DisplayName('kris')) // [first]
```

Each entity still has only one key per namespace. `lookupAll` returns a new array each time, or `[]` if there are no matches.

## Querying identifiers

An identifier works as a query parameter. Pass the identifier to match any entity that has one, or a key to match its owners.

```ts
// All entities with a Name and Position
world.query(Name, Position)

// Filter by key
world.query(Name('kris'), Position)

// A relation filter can select targets by key
world.query(ChildOf(Name('kris')))
```

Identifiers add no arguments to `each`. `Not`, `Or` and the tracking modifiers take the identifier itself, not a key.

> [!NOTE]
> `lookup` and `lookupAll` find every entity, including those with `IsExcluded`. Queries follow the normal exclusion rules.

## Scoped identifiers

Pass an exclusive relation as `scope` to make keys unique per parent instead of per world. A scoped lookup takes a path with one key per level, or starts from a known parent entity.

```ts
// The scoped relation must have exclusive set to true
const ChildOf = relation({ exclusive: true, autoDestroy: 'orphan' })
const Name = identifier({ scope: ChildOf })

const robot = world.spawn(Name('robot'))
const arm = world.spawn(Name('arm'), ChildOf(robot))
const motor = world.spawn(Name('motor'), ChildOf(arm))

// A path from the root
world.lookup(Name('robot'), Name('arm'), Name('motor')) // motor

// A path from a known parent
world.lookup(arm, Name('motor')) // motor

// Only the root scope is searched
world.lookup(Name('motor')) // undefined
```

Paths can mix identifier types. A global ID can find the starting entity, followed by local names.

```ts
const RobotId = identifier<number>()
robot.add(RobotId(101))

world.lookup(RobotId(101), Name('arm'), Name('motor')) // motor
```

Reparenting moves names with the entity. A move that would put two siblings under the same key is refused.

> [!NOTE]
>
> - Lookup resolves one level at a time. It does not search descendants or fall back to ancestors, and a name containing dots or slashes is not parsed as a path.
> - Only the first key in a path can be unscoped.
> - Destroying a parent follows the relation's `autoDestroy`. With `'orphan'` the subtree is destroyed. Without it the children move to the root scope, and a child whose key is already taken there loses that key.
> - When a scoped identifier and its parent pair are passed to the same `spawn` or `add`, the pair is applied first.

### Querying scoped names

In a query, `Name('motor')` matches that local name under every parent. Add a relation to pick the parent, by entity or by its own name.

```ts
// Every motor, under any parent
world.query(Name('motor'))

// A known immediate parent
world.query(Name('motor'), ChildOf(arm), Position)

// A motor under the arm named "arm", under the robot with ID 101
world.query(Name('motor'), ChildOf(Name('arm'), ChildOf(RobotId(101))), Position)
```

> [!NOTE]
> Separate terms such as `world.query(Name('robot'), Name('motor'))` ask for one entity that owns both keys, which matches nothing. Nest relation filters to express a path. To match only a robot at the root, add `Not(ChildOf('*'))` to its filter.

## Events

Identifier callbacks receive the entity and its key.

```ts
// A key of this identifier was assigned
world.onAdd(WireId, (entity, key) => {})

// This exact key was released
world.onRemove(WireId(123), (entity, key) => {})

// Every assignment for one entity, both a first key and a replacement
player.onChange(WireId, (entity, key) => {})
```

Queries with identifiers work with `onEnter` and `onExit` like any other. See [query lifecycle](../query/introduction.md#query-lifecycle).

```ts
world.onEnter([Name('kris'), WireId(123)], (entity) => {})
```

## React

Use the existing hooks to observe identifiers in either direction.

```ts
import { useHas, useQuery, useQueryFirst, useTarget } from 'koota/react'

const players = useQuery(DisplayName('kris')) // Every matching entity
const player = useQueryFirst(WireId(123)) // Entity | undefined
const name = useTarget(player, Name) // string | undefined
const hasName = useHas(player, Name) // Has any name
const isKris = useHas(player, Name('kris')) // Has this name
```

See the [React API](../frameworks/react.md) for details. The [Svelte bindings](../frameworks/svelte.md) take identifiers the same way.

## Summary

| Operation                 | Result                                   |
| ------------------------- | ---------------------------------------- |
| `entity.add(I(key))`      | Assign a key, replacing the current one  |
| `entity.remove(I(key))`   | Release the key if it is the current one |
| `entity.remove(I)`        | Release the current key                  |
| `entity.has(I(key))`      | Test for this exact key                  |
| `entity.has(I)`           | Test for any key                         |
| `entity.targetFor(I)`     | Read the current key, or `undefined`     |
| `world.lookup(I(key))`    | Find one owner, or `undefined`           |
| `world.lookupAll(I(key))` | Find all owners as a new array           |
